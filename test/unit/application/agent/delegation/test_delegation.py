"""Role-chat delegation: origin bindings, deliveries, the role's answers and invalidation."""

from __future__ import annotations

import json

import pytest

from application.agent.delegation.bind_delegation_origin import DELEGATION_PROFILES
from sdk.agent import (
    AgentDelegationRequest,
    AgentInputAnswer,
    AgentRequestError,
    AgentSessionRequest,
    AgentTaskRequest,
)
from test.unit.application.agent.gate_support import (
    USER,
    Folders,
    answer,
    make_service,
    terminal,
    wait_for,
)

REFS = {"quick": "quick-model", "deep": "deep-model"}


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    (value.authorized / "notes.txt").write_bytes(b"notes\n")
    (value.private / "secret.txt").write_bytes(b"secret\n")
    return value


@pytest.fixture
def service(tmp_path, folders):
    owner = make_service(tmp_path, folders)
    owner.start()
    yield owner
    owner.close()


def role(service, conversation="chat-1", branch="main"):
    origin = service.bind_delegation_origin(conversation, branch, source_turn_id="turn-1")
    return service.bind(origin, profile_ids=DELEGATION_PROFILES)


def delegate(service, text="Summarize the notes.", *, request_id=None, effort="heavy", **scope):
    return service.delegate_task(
        scope.get("conversation", "chat-1"),
        scope.get("branch", "main"),
        AgentDelegationRequest(task=text, effort=effort, request_id=request_id),
        backend_id="mock",
        model_refs=REFS,
    )


def planned(service, plan, *, profile="quick", request_id="planned-1"):
    """A role task with a mock plan, which the delegation request itself never allows."""
    client = role(service)
    session = client.create_session(
        AgentSessionRequest(backend_id="mock", profile_id=profile, model_ref=REFS[profile])
    )
    receipt = client.submit_task(
        AgentTaskRequest(
            request_id=request_id,
            session_id=session.session_id,
            origin=client.origin,
            input={"text": "Look into it."},
            context=[{"kind": "text", "source": "mock:plan", "text": json.dumps(plan)}],
            lifetime="origin-bound",
        )
    )
    return client, receipt.task_id


def deliveries(service, client=None):
    return service.read_deliveries(client or role(service), limit=100)


def _code(failure) -> str:
    return failure.value.error.code


def test_binding_is_stable_across_restarts_and_scoped_per_branch(tmp_path, folders):
    first = make_service(tmp_path, folders)
    origin = first.bind_delegation_origin("chat-1", "main")
    assert origin.context_epoch == 0 and origin.caller_id == f"roleplay:{origin.chat_instance_id}"
    assert first.bind_delegation_origin("chat-1", "main") == origin
    other = first.bind_delegation_origin("chat-1", "side")
    assert other.chat_instance_id != origin.chat_instance_id
    assert first.origin_valid(origin)
    assert not first.origin_valid(origin.model_copy(update={"chat_instance_id": "ci_forged"}))
    first.close()
    with make_service(tmp_path, folders) as second:
        assert second.bind_delegation_origin("chat-1", "main") == origin
        assert second.origin_valid(origin)


def test_result_is_delivered_once_and_ack_is_idempotent(service):
    receipt = delegate(service, request_id="r-1")
    client = role(service)
    task = terminal(client, receipt.task_id)
    assert task.status == "succeeded" and task.lifetime == "origin-bound"
    found = wait_for(lambda: deliveries(service))
    assert len(found) == 1
    report = found[0]
    assert (report.kind, report.task_id, report.root_task_id) == ("result", task.task_id, task.task_id)
    assert report.completion.status == "succeeded"
    assert report.request_text == "Summarize the notes." and report.created_at is not None
    assert deliveries(service) == found  # Reading alone removes nothing.
    service.ack_delivery(client, report.delivery_id)
    service.ack_delivery(client, report.delivery_id)  # A repeated ack is harmless.
    assert deliveries(service) == ()
    with pytest.raises(AgentRequestError) as failure:
        service.ack_delivery(client, "ad_unknown")
    assert _code(failure) == "INVALID_REQUEST"
    with pytest.raises(AgentRequestError) as failure:
        service.ack_delivery(role(service, branch="side"), report.delivery_id)
    assert _code(failure) == "AUTH_REQUIRED"


def test_unacked_reports_survive_a_restart(tmp_path, folders):
    first = make_service(tmp_path, folders)
    first.start()
    receipt = delegate(first)
    terminal(role(first), receipt.task_id)
    report = wait_for(lambda: deliveries(first))[0]
    first.close()
    with make_service(tmp_path, folders) as second:
        assert deliveries(second) == (report,)


def test_replayed_request_returns_the_first_receipt_without_a_new_session(service):
    first = delegate(service, request_id="same")
    admin = service.bind(USER, administrator=True)
    sessions = len(admin.list_sessions(limit=1000).sessions)
    assert delegate(service, request_id="same").task_id == first.task_id
    assert len(admin.list_sessions(limit=1000).sessions) == sessions
    with pytest.raises(AgentRequestError) as failure:
        delegate(service, "Something else.", request_id="same")
    assert _code(failure) == "IDEMPOTENCY_CONFLICT"
    session = next(
        item for item in admin.list_sessions(limit=1000).sessions
        if item.session_id == admin.get_task(first.task_id).session_id
    )
    assert session.profile_id == "deep"
    light = delegate(service, effort="light", request_id="light")
    light_session = admin.get_task(light.task_id).session_id
    assert {item.session_id: item.profile_id for item in admin.list_sessions(limit=1000).sessions}[
        light_session
    ] == "quick"


def test_role_answers_only_the_text_question_the_task_waits_on(service):
    client, task_id = planned(service, {"question": "Which folder?"})
    asked = wait_for(lambda: [item for item in deliveries(service) if item.kind == "question"])
    assert asked[0].input_request.question == "Which folder?"
    listed = service.list_delegated_tasks(client).tasks
    assert [item.pending_input.input_request_id for item in listed] == ["mock-question"]
    with pytest.raises(AgentRequestError) as failure:
        service.answer_delegated_question(client, task_id, "older-question", "docs")
    assert _code(failure) == "INPUT_STALE"
    service.answer_delegated_question(client, task_id, "mock-question", "docs")
    service.answer_delegated_question(client, task_id, "mock-question", "docs")  # Replay.
    with pytest.raises(AgentRequestError) as failure:
        service.answer_delegated_question(client, task_id, "mock-question", "music")
    assert _code(failure) == "INPUT_STALE"
    task = terminal(client, task_id)
    assert task.result.data["answer"] == "docs"
    events = [event.type for event in client.read_events(task_id, limit=1000).events]
    assert events.count("input.resolved") == 1
    kinds = [item.kind for item in wait_for(lambda: deliveries(service) or None)]
    assert kinds == ["result"]  # The answered question went stale on its own.


def test_role_cannot_approve_a_confirmation(service, folders):
    secret = str(folders.private / "secret.txt")
    plan = {"native": [{"callId": "r1", "tool": "read", "arguments": {"path": secret}}]}
    client, task_id = planned(service, plan)
    reminder = wait_for(lambda: [item for item in deliveries(service) if item.kind == "confirmation"])
    question_id = reminder[0].input_request.input_request_id
    with pytest.raises(AgentRequestError) as failure:
        service.answer_delegated_question(client, task_id, question_id, "yes")
    assert _code(failure) == "CONFIRMATION_REQUIRED"
    with pytest.raises(AgentRequestError) as failure:
        client.respond_input(task_id, AgentInputAnswer(input_request_id=question_id, value=True))
    assert _code(failure) == "AUTH_REQUIRED"
    answer(service.bind(USER, administrator=True), task_id, False, key="agent.confirm.readOutside")
    assert terminal(client, task_id).result.data["native"][0]["allowed"] is False


def test_invalidation_cancels_bound_work_and_drops_its_reports(service):
    done = delegate(service, request_id="done")
    terminal(role(service), done.task_id)
    stale_report = wait_for(lambda: deliveries(service))[0]
    old = role(service)
    client, running = planned(service, {"delayMs": 3000}, request_id="slow")
    wait_for(lambda: client.get_task(running).status == "running")
    queued = delegate(service, request_id="queued").task_id
    assert service.invalidate_origin("chat-1", "main", reason="history cleared") == 2
    admin = service.bind(USER, administrator=True)
    assert terminal(admin, running).status == "cancelled"
    assert terminal(admin, queued).status == "cancelled"
    assert not service.origin_valid(old.origin)
    with pytest.raises(AgentRequestError):
        old.get_task(done.task_id)  # The closed context is no longer visible.
    fresh = role(service)
    assert fresh.origin.context_epoch == 1
    assert fresh.origin.chat_instance_id == old.origin.chat_instance_id
    assert deliveries(service, fresh) == ()  # Nothing reported for the closed context.
    service.ack_delivery(fresh, stale_report.delivery_id)  # Voided: acking is a no-op.
    later = delegate(service, request_id="after")
    assert terminal(fresh, later.task_id).status == "succeeded"
    assert [item.task_id for item in wait_for(lambda: deliveries(service, fresh))] == [later.task_id]
    assert service.invalidate_origin("chat-9", "main") == 0


def test_handoff_reports_once_through_the_successor(service):
    client, parent_id = planned(service, {"summary": "x\nESCALATE: bigger", "handoff": {}})
    head = wait_for(
        lambda: (task := service.delegated_task(client, parent_id)).task_id != parent_id and task
    )
    assert terminal(client, head.task_id).status == "succeeded"
    reports = wait_for(lambda: deliveries(service))
    assert [(item.task_id, item.root_task_id) for item in reports] == [(head.task_id, parent_id)]
    assert [item.task.task_id for item in service.list_delegated_tasks(client).tasks] == [head.task_id]
    assert service.list_delegated_tasks(client, recent=0).tasks == ()
    with pytest.raises(AgentRequestError):
        service.list_delegated_tasks(client, recent=51)


def test_role_cancels_the_job_through_its_root_id(service):
    client, parent_id = planned(service, {"delayMs": 3000})
    wait_for(lambda: client.get_task(parent_id).status == "running")
    assert service.cancel_delegated_task(client, parent_id).status == "cancelling"
    assert terminal(client, parent_id).status == "cancelled"
    reports = wait_for(lambda: deliveries(service))
    assert reports[0].completion.status == "cancelled"


def test_user_clients_cannot_use_role_views(service):
    admin = service.bind(USER, administrator=True)
    with pytest.raises(AgentRequestError) as failure:
        service.read_deliveries(admin)
    assert _code(failure) == "AUTH_REQUIRED"
    with pytest.raises(AgentRequestError) as failure:
        service.list_delegated_tasks(admin)
    assert _code(failure) == "AUTH_REQUIRED"
