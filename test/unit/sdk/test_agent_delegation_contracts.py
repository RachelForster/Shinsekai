"""Role delegation contracts: deliveries, host-attached context and the requester port."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from sdk.agent import (
    AGENT_CONTEXT_RECENT_DIALOGUE,
    AGENT_CONTEXT_USER_UTTERANCE,
    AgentDelegatedTask,
    AgentDelegatedTaskPage,
    AgentDelegationInbox,
    AgentDelegationRequest,
    AgentDelivery,
    AgentErrorCode,
    AgentInputRequest,
    AgentOrigin,
    AgentRequester,
    AgentRequestError,
    AgentTask,
    AgentTaskCompletion,
    NullAgentRequester,
)

NOW = datetime(2026, 12, 15, tzinfo=timezone.utc)


def _origin() -> AgentOrigin:
    return AgentOrigin(
        kind="roleplay", caller_id="roleplay:ci-01", conversation_id="chat-01",
        branch_id="main", chat_instance_id="ci-01", source_turn_id="turn-02",
        context_epoch=0,
    )


def _question(kind: str = "question") -> AgentInputRequest:
    return AgentInputRequest(input_request_id="q-01", kind=kind, question="Which folder?")


def test_old_result_deliveries_still_parse_and_carry_new_fields_on_the_wire():
    delivery = AgentDelivery(
        delivery_id="ad-01", task_id="at-01", origin=_origin(),
        completion=AgentTaskCompletion(status="cancelled"),
    )
    assert delivery.kind == "result"
    wire = delivery.to_wire()
    assert wire["kind"] == "result" and wire["inputRequest"] is None
    assert AgentDelivery.model_validate(wire) == delivery


@pytest.mark.parametrize("kind", ["question", "confirmation"])
def test_question_and_confirmation_deliveries_carry_their_request(kind):
    delivery = AgentDelivery(
        delivery_id="ad-02", task_id="at-01", origin=_origin(), kind=kind,
        input_request=_question(kind), request_text="Tidy the notes", created_at=NOW,
    )
    assert AgentDelivery.model_validate(delivery.to_wire()) == delivery


@pytest.mark.parametrize("values", [
    {"kind": "result"},
    {"kind": "result", "completion": AgentTaskCompletion(status="cancelled"),
     "input_request": _question()},
    {"kind": "question"},
    {"kind": "question", "input_request": _question("confirmation")},
    {"kind": "confirmation", "input_request": _question("confirmation"),
     "completion": AgentTaskCompletion(status="cancelled")},
])
def test_delivery_payload_must_match_its_kind(values):
    with pytest.raises(ValidationError):
        AgentDelivery(delivery_id="ad-03", task_id="at-01", origin=_origin(), **values)


def test_delegation_request_takes_effort_and_host_context_only():
    request = AgentDelegationRequest(
        task="Read the README", effort="light", request_id="req-1", source_turn_id="turn-02",
        context=[
            {"kind": "text", "source": AGENT_CONTEXT_USER_UTTERANCE, "text": "look at it"},
            {"kind": "text", "source": AGENT_CONTEXT_RECENT_DIALOGUE, "text": "User: hi"},
        ],
    )
    assert AgentDelegationRequest.model_validate(request.to_wire()) == request
    assert AgentDelegationRequest(task="x").effort == "heavy"


def test_delegation_executor_is_an_open_identifier_for_the_host_to_check():
    request = AgentDelegationRequest(task="x", executor="a-later-agent")
    assert AgentDelegationRequest.model_validate(request.to_wire()).executor == "a-later-agent"


@pytest.mark.parametrize("override", [
    {"effort": "unlimited"},
    {"executor": " "},
    {"context": [{"kind": "text", "source": "mock:plan", "text": "{}"}]},
    {"context": [{"kind": "text", "source": "host:handoff", "text": "{}"}]},
    {"context": [{"kind": "resourceRef", "source": AGENT_CONTEXT_USER_UTTERANCE, "ref": "x"}]},
    {"context": [
        {"kind": "text", "source": AGENT_CONTEXT_RECENT_DIALOGUE, "text": "line"}
    ] * 5},
    {"context": [
        {"kind": "text", "source": AGENT_CONTEXT_RECENT_DIALOGUE, "text": "x" * 8001}
    ]},
    {"task": "x" * 4001},
    {"requestId": "r" * 201},
    {"lifetime": "detached"},
])
def test_delegation_request_rejects_forged_context_and_policy(override):
    with pytest.raises(ValidationError):
        AgentDelegationRequest.model_validate({"task": "inspect", **override})


def test_delegated_task_view_round_trips():
    task = AgentTask.model_validate({
        "requestId": "req-1", "sessionId": "as-01", "origin": _origin().to_wire(),
        "input": {"text": "Read"}, "lifetime": "origin-bound", "taskId": "at-01",
        "status": "waiting_input", "createdAt": NOW.isoformat(), "updatedAt": NOW.isoformat(),
    })
    page = AgentDelegatedTaskPage(tasks=[AgentDelegatedTask(task=task, pending_input=_question())])
    assert AgentDelegatedTaskPage.model_validate(page.to_wire()) == page


@pytest.mark.parametrize("operation,arguments", [
    ("list_agent_tasks", ()),
    ("answer_agent_question", ("at-01", "q-01", "the docs folder")),
])
def test_disabled_requester_cannot_list_or_answer(operation, arguments):
    requester = NullAgentRequester()
    assert isinstance(requester, AgentRequester)
    with pytest.raises(AgentRequestError) as failure:
        getattr(requester, operation)(*arguments)
    assert failure.value.error.code == AgentErrorCode.BACKEND_UNAVAILABLE


def test_inbox_port_names_the_chat_scope_not_a_model_origin():
    class Inbox:
        def read_deliveries(self, *, limit=100):
            return ()

        def ack_delivery(self, delivery_id):
            return None

        def invalidate_origin(self, *, conversation_id, branch_id, reason):
            return None

    assert isinstance(Inbox(), AgentDelegationInbox)
    assert AgentErrorCode("CONFIRMATION_REQUIRED") is AgentErrorCode.CONFIRMATION_REQUIRED
    assert AgentErrorCode("INPUT_STALE") is AgentErrorCode.INPUT_STALE
