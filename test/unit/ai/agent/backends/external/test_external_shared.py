"""The shared pieces every installed-agent adapter builds on."""

from __future__ import annotations

from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge

from external_agent_doubles import RecordingHost, make_task


def test_gate_refuses_unknown_tools_and_settles_allowed_ones(run_async):
    host = RecordingHost({"write": False})
    gate = GateBridge(host, make_task())

    async def scenario():
        unknown = await gate.check("c1", "web_fetch", {})
        denied = await gate.check("c2", "write", {"path": "a.txt", "content": "x"})
        allowed = await gate.check("c3", "read", {"path": "a.txt"})
        await gate.settle("c3")
        await gate.settle("c2")  # Never allowed: nothing to settle.
        await gate.plan([("Read the file", "in_progress"), ("", "pending"), ("Answer", "odd")])
        return unknown, denied, allowed

    unknown, denied, allowed = run_async(scenario())
    assert not unknown.allow and [check.tool_name for check in host.checks] == ["write", "read"]
    assert not denied.allow and allowed.allow
    assert [(item.call_id, item.tool_name) for item in host.settlements] == [("c3", "read")]
    assert host.tool_calls[0].arguments == {
        "steps": [{"title": "Read the file", "status": "in_progress"}, {"title": "Answer", "status": "pending"}]
    }


def test_gate_blocks_everything_without_the_host_gate(run_async):
    host = RecordingHost()
    verdict = run_async(GateBridge(host, make_task(tool_gate=False)).check("c1", "read", {"path": "a"}))
    assert not verdict.allow and host.checks == []


def test_events_keep_the_answer_and_close_open_work():
    events = ExternalEvents("attempt-1", secrets=("s3cret",))
    out = [*events.think("planning with s3cret " * 10), *events.say("Hello"), *events.say(" there")]
    out += [*events.tool_started("t1", "read", "a.txt"), *events.finish()]
    out.append(events.set_usage(10, 5, 0.01))
    completion = events.completion()
    kinds = [event.type.value for event in out]
    assert "thinking.delta" in kinds and "message.completed" in kinds
    assert all("s3cret" not in str(event.payload) for event in out)
    assert completion.status == "succeeded" and completion.result.summary == "Hello there"
    assert completion.result.data["usage"] == {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}
    assert [event.worker_seq for event in out] == list(range(1, len(out) + 1))


def test_a_programs_own_confirmation_goes_to_the_gate(run_async):
    host = RecordingHost({"external_step": False})
    gate = GateBridge(host, make_task())
    assert run_async(gate.confirm("Codex", "web_search", "weather in Tokyo")) is False
    check = host.checks[0]
    assert check.tool_name == "external_step"
    assert check.arguments == {"agent": "Codex", "tool": "web_search", "target": "weather in Tokyo"}
    assert run_async(GateBridge(RecordingHost(), make_task()).confirm("Codex", "x")) is True
    assert run_async(GateBridge(RecordingHost(), make_task(tool_gate=False)).confirm("Codex", "x")) is False
    assert host.settlements == []
