"""Native tool gate contracts and handoff fields of the Agent SDK."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from sdk.agent import (
    AgentInputRequest,
    AgentNativeToolCheck,
    AgentNativeToolGate,
    AgentNativeToolSettlement,
    AgentNativeToolVerdict,
    AgentTask,
    AgentTaskExecution,
)


def test_check_is_strict_and_round_trips_on_the_wire():
    check = AgentNativeToolCheck(
        call_id="c1", tool_name="read", arguments={"path": "a.txt"}, process_id=42
    )
    assert AgentNativeToolCheck.model_validate(check.to_wire()) == check
    assert check.to_wire()["processId"] == 42
    with pytest.raises(ValidationError):
        AgentNativeToolCheck.model_validate({**check.to_wire(), "allow": True})
    with pytest.raises(ValidationError):
        AgentNativeToolVerdict(call_id="c1", allow="yes")


def test_gate_protocol_is_optional_for_hosts():
    class Host:
        async def check_native_tool(self, request):
            return AgentNativeToolVerdict(call_id=request.call_id, allow=False)

        async def settle_native_tool(self, request):
            return None

    assert isinstance(Host(), AgentNativeToolGate)
    assert not isinstance(object(), AgentNativeToolGate)
    assert AgentNativeToolSettlement(call_id="c", tool_name="edit").is_error is False


def test_execution_defaults_keep_existing_backends_unchanged():
    execution = AgentTaskExecution.model_validate(
        {
            "taskId": "t",
            "attemptId": "a",
            "request": {
                "requestId": "r",
                "sessionId": "s",
                "origin": {"kind": "user", "callerId": "u"},
                "input": {"text": "x"},
                "lifetime": "detached",
            },
        }
    )
    assert execution.native_tools is None and execution.tool_gate is False


def test_handoff_and_message_key_fields_are_optional():
    request = AgentInputRequest(
        input_request_id="i",
        kind="confirmation",
        question="Allow?",
        message_key="agent.confirm.readOutside",
        message_params={"path": "C:/x"},
    )
    assert request.to_wire()["messageParams"] == {"path": "C:/x"}
    task = AgentTask.model_validate(
        {
            "taskId": "t2",
            "requestId": "r",
            "sessionId": "s",
            "origin": {"kind": "user", "callerId": "u"},
            "input": {"text": "x"},
            "lifetime": "detached",
            "status": "queued",
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z",
            "parentTaskId": "t1",
            "rootTaskId": "t1",
        }
    )
    assert (task.parent_task_id, task.root_task_id, task.escalated_to) == ("t1", "t1", None)
