"""Assistant app operations that write, go online or may cost money ask the user first.

Regression for the mid-term review item A02: ``shinsekai.bridge.write`` sent the
HTTP request with no user confirmation in between.
"""

from __future__ import annotations

import pytest

from application.agent.management import AgentProfile, AgentService
from application.agent.permissions.validate_host_tool_call import describe_call
from core.agent.permissions.tool_effect_declarations import HOST_TOOL_EFFECTS
from core.agent.permissions.tool_effects import decide_tool_call
from frontend_bridge_core.transport.agent_http_tools import (
    READ_APIS,
    WRITE_APIS,
    build_bridge_http_tools,
)
from sdk.agent import AgentHostToolCall, AgentInputAnswer
from test.unit.application.agent.gate_support import pending_request
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.test_management import (
    client_session,
    submit,
    terminal,
    wait_for,
)

SAVE = (
    "shinsekai.bridge.write",
    {"operation": "characters.save", "body": {"character": {"name": "Mika"}}},
)
RENDER = (
    "shinsekai.bridge.write",
    {"operation": "characters.sprites.render", "body": {"name": "Mika", "prompt": "smile"}},
)
LIST = ("shinsekai.bridge.read", {"operation": "characters.list"})


def service_for(tmp_path, bridge, **profile) -> AgentService:
    server, _, _ = bridge
    tools = build_bridge_http_tools(*server.server_address, "private-bridge-token")
    names = tuple(tool.definition.name for tool in tools)
    return AgentService(
        tmp_path / "agent.sqlite",
        tools=tools,
        profiles=(AgentProfile(tool_names=names, **profile),),
    )


def plan(*calls) -> dict:
    return {
        "tools": [
            {"callId": f"call-{index}", "name": name, "arguments": arguments}
            for index, (name, arguments) in enumerate(calls)
        ]
    }


def confirmation(client, task_id) -> dict:
    """The confirmation the task waits on; fails fast if the task ends without asking."""
    seen = wait_for(
        lambda: pending_request(client, task_id)
        or client.get_task(task_id).status.is_terminal
    )
    assert isinstance(seen, dict), "the operation ran without asking the user"
    assert seen["kind"] == "confirmation"
    return seen


def reply(client, task_id, request, value) -> None:
    client.respond_input(
        task_id,
        AgentInputAnswer(input_request_id=request["inputRequestId"], value=value),
    )


def test_refused_write_never_reaches_the_bridge(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(SAVE))
        request = confirmation(client, receipt.task_id)
        assert request["messageKey"] == "agent.confirm.hostWrite"
        params = request["messageParams"]
        assert (params["operation"], params["subject"], params["effects"]) == (
            "characters.save",
            "app.characters",
            "write",
        )
        reply(client, receipt.task_id, request, False)
        task = terminal(client, receipt.task_id)
    assert requests == []
    assert task.status == "failed" and task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]


def test_unanswered_write_expires_without_reaching_the_bridge(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge, input_timeout_ms=200) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(SAVE))
        confirmation(client, receipt.task_id)
        task = terminal(client, receipt.task_id)
    assert requests == []
    assert task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]


def test_expired_confirmation_lets_the_next_read_run(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge, input_timeout_ms=200) as owner:
        client, session = client_session(owner)
        task_id = submit(client, session, plan={"delayMs": 30000}).task_id
        wait_for(lambda: client.get_task(task_id).status == "running")
        write = AgentHostToolCall(call_id="write", name=SAVE[0], arguments=SAVE[1])
        assert owner._invoke_tool(task_id, write).error.code == "TOOL_DENIED"
        # Nobody answered: the task is running again, not stuck in waiting_input.
        assert client.get_task(task_id).status == "running"
        events = client.read_events(task_id, limit=1000).events
        expired = [event for event in events if event.type == "input.expired"]
        asked = [event for event in events if event.type == "input.requested"]
        assert len(expired) == 1
        assert expired[0].payload.input_request_id == asked[0].payload.input_request_id
        read = AgentHostToolCall(call_id="read", name=LIST[0], arguments=LIST[1])
        result = owner._invoke_tool(task_id, read)
        assert result.ok, result.error
        client.cancel_task(task_id)
        terminal(client, task_id)
    assert [request[0] for request in requests] == ["GET"]  # Only the read was sent.


def test_worker_cannot_claim_a_question_expired(tmp_path, bridge):
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        task_id = submit(client, session, plan={"delayMs": 30000}).task_id
        task = wait_for(
            lambda: value if (value := client.get_task(task_id)).status == "running" else None
        )
        event = {
            "attemptId": task.attempt_id,
            "workerSeq": 10_000,
            "timestamp": "2026-12-15T00:00:00Z",
            "type": "input.expired",
            "payload": {"inputRequestId": "anything"},
        }
        with pytest.raises(ValueError, match="Host-owned"):
            owner._notification("task.event", {"taskId": task_id, "event": event})
        client.cancel_task(task_id)
        terminal(client, task_id)


def test_approved_write_is_sent_once(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(SAVE))
        reply(client, receipt.task_id, confirmation(client, receipt.task_id), True)
        task = terminal(client, receipt.task_id)
    assert task.status == "succeeded", task.error
    assert [request[:2] for request in requests] == [("POST", "/api/characters")]
    assert [effect.state for effect in task.result.effects] == ["applied"]


def test_generation_that_may_cost_money_says_so(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(RENDER))
        request = confirmation(client, receipt.task_id)
        assert request["messageKey"] == "agent.confirm.hostCost"
        assert "Mika" in request["messageParams"]["detail"]
        reply(client, receipt.task_id, request, False)
        terminal(client, receipt.task_id)
    assert requests == []


def test_reads_run_without_asking(tmp_path, bridge):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        task = terminal(client, submit(client, session, plan=plan(LIST, LIST)).task_id)
        events = client.read_events(task.task_id).events
    assert task.status == "succeeded", task.error
    assert not any(event.type == "input.requested" for event in events)
    assert len(requests) == 2


@pytest.mark.parametrize("value", [True, False])
def test_duplicate_call_id_is_asked_and_run_at_most_once(tmp_path, bridge, value):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        call = {"callId": "same", "name": SAVE[0], "arguments": SAVE[1]}
        receipt = submit(client, session, plan={"tools": [call, call]})
        reply(client, receipt.task_id, confirmation(client, receipt.task_id), value)
        task = terminal(client, receipt.task_id)
        asked = [
            event
            for event in client.read_events(task.task_id).events
            if event.type == "input.requested"
        ]
    assert len(asked) == 1
    assert len(requests) == (1 if value else 0)


def test_every_bridge_operation_declares_its_effects():
    reads = HOST_TOOL_EFFECTS["shinsekai.bridge.read"].operations
    writes = HOST_TOOL_EFFECTS["shinsekai.bridge.write"].operations
    assert set(reads) == set(READ_APIS) and set(writes) == set(WRITE_APIS)
    assert all(decide_tool_call(effects).verdict == "allow" for effects in reads.values())
    assert all(decide_tool_call(effects).verdict == "confirm" for effects in writes.values())
    assert all(effects.subject for effects in (*reads.values(), *writes.values()))


def test_confirmation_detail_is_short_and_hides_credentials():
    detail = describe_call(
        {
            "operation": "plugins.configure",
            "params": {"plugin_id": "weather", "page_id": "main"},
            "body": {"values": {"apiKey": "sk-private-value-123", "city": "Kyoto", "units": ["c"]}},
        }
    )
    assert detail.splitlines() == [
        "plugin_id=weather",
        "page_id=main",
        "values.apiKey=<redacted>",
        "values.city=Kyoto",
        "values.units=[1]",
    ]
    long = describe_call({"body": {f"k{index}": "v" * 200 for index in range(12)}})
    assert len(long.splitlines()) == 9 and long.endswith("…")
    assert all(len(line) <= 84 for line in long.splitlines())
