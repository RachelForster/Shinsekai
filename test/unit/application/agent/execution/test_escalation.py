"""Quick-to-deep escalation, verified handoff and the dispatch entry."""

from __future__ import annotations

import json
import os

import pytest

from application.agent.execution.dispatch_task import dispatch_task, profile_for_effort
from application.agent.execution.escalate_task import escalation_marker
from sdk.agent import AgentLimits
from test.unit.application.agent.gate_support import (
    USER,
    Approver,
    Folders,
    answer,
    children,
    make_service,
    native_data,
    pending_request,
    start,
    terminal,
    wait_for,
)


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    (value.authorized / "a.txt").write_bytes(b"alpha\nend\n")
    (value.authorized / "b.txt").write_bytes(b"bravo\n")
    return value


@pytest.fixture
def service(tmp_path, folders):
    owner = make_service(tmp_path, folders)
    owner.start()
    yield owner
    owner.close()


def _edit(call_id, path, old, new, **extra):
    return {
        "callId": call_id,
        "tool": "edit",
        "arguments": {"path": str(path), "edits": [{"oldText": old, "newText": new}]},
        **extra,
    }


def _child(client, parent_id):
    return wait_for(lambda: (found := children(client, parent_id)) and found[0])


def test_second_file_is_blocked_and_handed_to_deep(service, folders):
    a, b = folders.authorized / "a.txt", folders.authorized / "b.txt"
    spelled = str(folders.authorized / "x" / ".." / "a.txt")
    if os.name == "nt":
        spelled = spelled.upper()
    plan = {
        "native": [
            _edit("e1", a, "end\n", "end\none\n"),
            _edit("e2", spelled, "one\n", "one\ntwo\n"),
            _edit("e3", b, "bravo\n", "bravo!\n"),
        ],
        "handoff": {"summary": "Deep took over."},
    }
    client, parent_id = start(service, "quick", plan)
    with Approver(client) as approver:
        approver.task_ids.add(parent_id)
        parent = terminal(client, parent_id)
        assert b.read_bytes() == b"bravo\n"  # Blocked before it could land.
        child = terminal(client, _child(client, parent_id).task_id)
    # Same file under another spelling is the same target; only one card for A.
    assert [request["messageKey"] for request in approver.seen] == ["agent.confirm.overwrite"]
    assert a.read_bytes() == b"alpha\nend\none\ntwo\n"
    assert parent.status == "interrupted" and parent.error.code == "ESCALATED"
    assert parent.error.details["reason"]["reason"] == "second_file"
    assert parent.escalated_to == child.task_id
    assert (child.parent_task_id, child.root_task_id) == (parent_id, parent_id)
    assert child.status == "succeeded" and child.attempt_id != parent.attempt_id
    checkpoint = child.result.data["checkpoint"]
    assert checkpoint["files"][0]["appliedWrites"] == 2
    assert "+two" in checkpoint["files"][0]["diffFromOriginal"]
    session = {s.session_id: s for s in client.list_sessions(limit=1000).sessions}[child.session_id]
    assert (session.profile_id, session.model_ref) == ("deep", "deep-model")


def test_quick_budget_escalates_once(service, folders):
    reads = [
        {"callId": f"r{index}", "tool": "read", "arguments": {"path": str(folders.authorized / "a.txt")}}
        for index in range(3)
    ]
    plan = {"native": reads, "handoff": {"native": reads}}
    client, parent_id = start(service, "quick", plan, limits=AgentLimits(max_tool_calls=2))
    parent = terminal(client, parent_id)
    assert parent.error.code == "ESCALATED"
    assert parent.error.details["reason"] == {"reason": "budget", "limit": "maxToolCalls"}
    child = terminal(client, _child(client, parent_id).task_id)
    assert child.status == "succeeded"
    assert child.limits.max_tool_calls == 80
    assert children(client, child.task_id) == []  # A handoff never escalates again.


def test_declared_escalation_marker(service, folders):
    plan = {"summary": "Read the notes.\nESCALATE: needs a shell", "handoff": {}}
    client, parent_id = start(service, "quick", plan)
    parent = terminal(client, parent_id)
    assert parent.error.details["reason"] == {"reason": "declared", "detail": "needs a shell"}
    assert terminal(client, _child(client, parent_id).task_id).status == "succeeded"
    assert escalation_marker("done\n  ESCALATE: x  \n") == "x"
    assert escalation_marker("ESCALATE: x\nmore text") is None


def test_crash_after_write_hands_over_and_line_is_added_once(service, folders):
    a = folders.authorized / "a.txt"
    append = _edit("e1", a, "end\n", "end\nadded\n", crashAfterApply=True, unlessContains="added")
    plan = {"native": [append], "handoff": {"native": [{**append, "crashAfterApply": False, "callId": "e2"}]}}
    client, parent_id = start(service, "quick", plan)
    with Approver(client) as approver:
        approver.task_ids.add(parent_id)
        parent = terminal(client, parent_id)
        child = terminal(client, _child(client, parent_id).task_id)
    assert a.read_bytes() == b"alpha\nend\nadded\n"
    assert parent.error.code == "ESCALATED"
    assert parent.error.details["reason"]["reason"] == "worker_lost"
    assert {effect.call_id: effect.state for effect in parent.result.effects} == {"native:e1": "applied"}
    checkpoint = child.result.data["checkpoint"]
    assert checkpoint["openSteps"] == [{"tool": "edit", "path": os.path.realpath(a), "verdict": "applied"}]
    assert native_data(child)[0]["skipped"] is True
    assert parent.attempt_id and child.attempt_id and parent.attempt_id != child.attempt_id


@pytest.mark.parametrize("interruption", ["crashAfterApply", "reportError"])
def test_unknown_outcome_pauses_for_the_user(service, folders, interruption):
    a = folders.authorized / "a.txt"
    torn = _edit("e1", a, "end\n", "end\nadded\n", writeInstead="half", **{interruption: True})
    plan = {"native": [torn], "summary": "ESCALATE: review existing changes", "handoff": {}}
    client, parent_id = start(service, "quick", plan)
    with Approver(client) as approver:
        approver.task_ids.add(parent_id)
        parent = terminal(client, parent_id)
    held = _child(client, parent_id)
    request = wait_for(lambda: pending_request(client, held.task_id))
    assert request["messageKey"] == "agent.handoff.reviewUnknown"
    assert os.path.realpath(a) in request["messageParams"]["paths"]
    assert {effect.call_id: effect.state for effect in parent.result.effects} == {"native:e1": "unknown"}
    held = client.get_task(held.task_id)
    assert held.status == "waiting_input" and held.attempt_id is None  # Not retried.
    answer(client, held.task_id, False)
    assert terminal(client, held.task_id).status == "cancelled"
    assert a.read_bytes() == b"half"


def test_handoff_waits_until_the_old_executor_exited(service, folders, monkeypatch):
    monkeypatch.setattr(service, "_process_alive", lambda pid: True)
    monkeypatch.setattr("application.agent.execution.escalate_task._EXIT_WAIT_SECONDS", 0.2)
    read = {"callId": "r1", "tool": "read", "arguments": {"path": str(folders.authorized / "a.txt")}}
    # The gated call reports the executor's process; it is still "alive".
    client, parent_id = start(service, "quick", {"native": [read], "summary": "x\nESCALATE: too big"})
    parent = terminal(client, parent_id)
    assert parent.error.code == "HANDOFF_BLOCKED"
    assert children(client, parent_id) == []


def test_escalation_keeps_the_original_scope(service, folders, tmp_path):
    extra = tmp_path / "later"
    extra.mkdir()
    (extra / "c.txt").write_bytes(b"c\n")
    read_c = {"callId": "c1", "tool": "read", "arguments": {"path": str(extra / "c.txt")}}
    plan = {"summary": "x\nESCALATE: more", "handoff": {"native": [read_c]}}
    client, parent_id = start(service, "quick", plan)
    wait_for(lambda: service._store.get("scope", parent_id))
    folders.roots.append(str(extra))  # Authorized only after the task began.
    terminal(client, parent_id)
    child = _child(client, parent_id)
    answer(client, child.task_id, False, key="agent.confirm.readOutside")
    assert native_data(terminal(client, child.task_id))[0]["allowed"] is False


def test_dispatch_maps_effort_to_profile(service):
    assert profile_for_effort("light") == "quick"
    assert profile_for_effort("heavy") == profile_for_effort(None) == "deep"
    client = service.bind(USER, profile_ids=("quick", "deep"))
    refs = {"quick": "quick-model", "deep": "deep-model"}
    receipts = {
        effort: dispatch_task(
            client,
            backend_id="mock",
            model_refs=refs,
            effort=effort,
            text="Summarize.",
            request_id=f"dispatch-{effort}",
            context=[{"kind": "text", "source": "mock:plan", "text": json.dumps({})}],
        )
        for effort in ("light", "heavy")
    }
    sessions = {s.session_id: s for s in client.list_sessions(limit=100).sessions}
    for effort, profile in (("light", "quick"), ("heavy", "deep")):
        task = terminal(client, receipts[effort].task_id)
        assert sessions[task.session_id].profile_id == profile
        assert sessions[task.session_id].model_ref == refs[profile]
