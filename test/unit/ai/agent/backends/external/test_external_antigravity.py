"""Antigravity through its ACP server, against a scripted fake ``agy acp``."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from sdk.agent import AgentRequestError

from antigravity_doubles import OPTIONS, SHELL, PickyHost, ask, replies, scripted, sent, update
from external_agent_doubles import RecordingHost, collect, make_session, make_task

def kinds(events) -> list[str]:
    return [event.type.value for event in events]


def quoted(path) -> str:
    return "'" + str(path) + "'"


def test_permission_requests_go_through_the_gate_and_pick_once_options(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    notes = session.workspace / "notes.txt"
    notes.write_bytes(b"alpha beta\n")
    moved = session.workspace / "moved.txt"
    blocked = str(session.workspace / "blocked.txt")
    turn = [
        update("tool_call", toolCallId="t1", title="git status", kind="execute", status="pending",
               rawInput={"CommandLine": "git status", "Cwd": str(session.workspace)}),
        ask({"toolCallId": "t1"}),
        update("tool_call_update", toolCallId="t1", status="completed"),
        ask({"toolCallId": "t2", "kind": "edit", "content": [
            {"type": "diff", "path": str(notes), "oldText": "alpha", "newText": "ALPHA"},
            {"type": "diff", "path": str(notes), "oldText": "beta", "newText": "BETA"},
        ]}),
        ask({"toolCallId": "t3", "kind": "edit", "content": [
            {"type": "diff", "path": blocked, "oldText": None, "newText": "x"},
        ]}),
        ask({"toolCallId": "t4", "kind": "delete", "locations": [{"path": str(notes)}]}),
        ask({"toolCallId": "t5", "kind": "execute", "rawInput": {"CommandLine": "dir", "Cwd": str(tmp_path)}}),
        ask({"toolCallId": "t6", "kind": "read", "locations": [{"path": str(notes)}]}),
        ask({"toolCallId": "t7", "kind": "fetch", "rawInput": {"url": "https://example.com/docs"}}),
        ask({"toolCallId": "t8", "kind": "move", "locations": [{"path": str(notes)}, {"path": str(moved)}]}),
        ask({"toolCallId": "t9", "title": "docs-server: search_docs", "rawInput": {"query": "acp"}}),
        ask({"toolCallId": "t10", "kind": "search", "rawInput": {"Query": "TODO", "SearchPath": "src"}}),
        ask({"toolCallId": "t11", "kind": "delete", "rawInput": {"path": blocked}}),
        update("tool_call_update", toolCallId="t2", status="failed"),
    ]
    adapter, log = scripted(tmp_path, turn=turn)
    host = PickyHost()
    out = run_async(collect(adapter, session, make_task(), host))

    checks = [(check.tool_name, check.arguments) for check in host.checks]
    if SHELL == "powershell":
        delete = f"Remove-Item -LiteralPath {quoted(notes)}"
        move = f"Move-Item -LiteralPath {quoted(notes)} -Destination {quoted(moved)}"
        delete_blocked = f"Remove-Item -LiteralPath {quoted(blocked)}"
    else:
        delete, move = f"rm -- {quoted(notes)}", f"mv -- {quoted(notes)} {quoted(moved)}"
        delete_blocked = f"rm -- {quoted(blocked)}"
    assert checks == [
        (SHELL, {"command": "git status"}),
        ("edit", {"path": str(notes), "edits": [
            {"oldText": "alpha", "newText": "ALPHA"}, {"oldText": "beta", "newText": "BETA"},
        ]}),
        ("write", {"path": blocked, "content": "x"}),
        (SHELL, {"command": delete}),
        (SHELL, checks[4][1]),
        ("read", {"path": str(notes)}),
        ("external_step", {"agent": "Antigravity", "tool": "fetch", "target": "https://example.com/docs"}),
        (SHELL, {"command": move}),
        ("external_step", {
            "agent": "Antigravity", "tool": "docs-server: search_docs", "target": "docs-server: search_docs",
        }),
        ("external_step", {"agent": "Antigravity", "tool": "search", "target": "TODO"}),
        (SHELL, {"command": delete_blocked}),
    ]
    assert str(tmp_path) in checks[4][1]["command"] and checks[4][1]["command"].endswith("dir")
    chosen = [reply["result"]["outcome"]["optionId"] for reply in replies(log)]
    assert chosen == ["yes", "yes", "no", "yes", "yes", "yes", "yes", "yes", "yes", "yes", "no"]
    assert [(item.tool_name, item.is_error) for item in host.settlements] == [
        (SHELL, False), ("edit", True), (SHELL, True), (SHELL, True), ("read", True), (SHELL, True),
    ]
    tools = {
        event.payload.activity_id.rsplit(":", 1)[-1]: (event.payload.name, event.payload.target)
        for event in out
        if event.type.value == "activity.updated" and event.payload.kind == "tool"
    }
    assert tools["t7"] == ("fetch", "https://example.com/docs")
    assert tools["t9"] == ("tool", "docs-server: search_docs")
    assert tools["t10"] == ("grep", "TODO")
    assert tools["t8"] == ("move", str(notes)) and tools["t4"] == ("delete", str(notes))
    assert kinds(out)[-1] == "task.completed" and out[-1].payload.status == "succeeded"


def test_steps_agys_settings_want_confirmed_follow_the_permission_level(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    no_reject = [option for option in OPTIONS if option["kind"] != "reject_once"]
    turn = [
        ask({"toolCallId": "s1", "kind": "fetch", "title": "Fetch https://example.com"}),
        ask({"toolCallId": "s2", "kind": "other", "title": "mcp: create_issue", "rawInput": {"name": "bug"}}),
        {"request": "session/request_permission",
         "params": {"toolCall": {"toolCallId": "s3", "kind": "think"}, "options": no_reject}},
        ask({"toolCallId": "s4", "kind": "execute", "rawInput": {"CommandLine": "git status"}}),
    ]
    adapter, log = scripted(tmp_path, turn=turn)
    host = RecordingHost({"external_step": False})
    out = run_async(collect(adapter, session, make_task(), host))

    outcomes = [reply["result"]["outcome"] for reply in replies(log)]
    assert outcomes == [
        {"outcome": "selected", "optionId": "no"},
        {"outcome": "selected", "optionId": "no"},
        {"outcome": "cancelled"},
        {"outcome": "selected", "optionId": "yes"},
    ]
    assert [(check.tool_name, check.arguments.get("tool"), check.arguments.get("target")) for check in host.checks] == [
        ("external_step", "fetch", "Fetch https://example.com"),
        ("external_step", "mcp: create_issue", "mcp: create_issue"),
        ("external_step", "think", ""),
        (SHELL, None, None),
    ]
    assert out[-1].payload.status == "succeeded"


@pytest.mark.parametrize("initial", [True, False])
def test_a_failed_mode_reset_stops_execution(tmp_path, run_async, initial):
    session = make_session(tmp_path, "antigravity")
    turn = [
        update("current_mode_update", currentModeId="accept-edits"),
        update("agent_message_chunk", content={"type": "text", "text": "Done."}),
    ]
    adapter, log = scripted(tmp_path, turn=turn, mode="auto" if initial else "default", set_mode_error=True)
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert caught.value.error.code == "BACKEND_UNAVAILABLE"
    assert len(sent(log, "session/set_mode")) == 1
    assert len(sent(log, "session/prompt")) == (0 if initial else 1)


def test_fs_requests_are_checked_and_carried_out(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    notes = session.workspace / "notes.txt"
    notes.write_bytes(b"one\ntwo\nthree\n")
    key_file = session.workspace / "blocked.env"
    key_file.write_bytes(b"TOKEN=hunter2\n")
    fresh = session.workspace / "sub" / "fresh.txt"
    turn = [
        {"request": "fs/read_text_file", "params": {"path": str(notes), "line": 2, "limit": 1}},
        {"request": "fs/read_text_file", "params": {"path": str(key_file)}},
        {"request": "fs/write_text_file", "params": {"path": str(fresh), "content": "fresh\n"}},
        {"request": "fs/write_text_file", "params": {"path": str(session.workspace / "blocked.txt"), "content": "x"}},
        {"request": "_antigravity/ask_question", "params": {"question": "?"}},
    ]
    adapter, log = scripted(tmp_path, turn=turn)
    host = PickyHost()
    run_async(collect(adapter, session, make_task(), host))

    read, denied, wrote, refused, unknown = replies(log)
    assert read["result"] == {"content": "two\n"}
    assert "result" not in denied and denied["error"]["code"] == -32001
    assert "hunter2" not in json.dumps(denied)
    assert wrote["result"] == {} and fresh.read_bytes() == b"fresh\n"
    assert "error" in refused and not (session.workspace / "blocked.txt").exists()
    assert unknown["error"]["code"] == -32601
    assert [check.tool_name for check in host.checks] == ["read", "read", "write", "write"]
    assert [(item.tool_name, item.is_error) for item in host.settlements] == [("read", False), ("write", False)]


def test_a_write_allowed_through_a_permission_request_is_not_asked_again(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    target = str(session.workspace / "hello.txt")
    existing = session.workspace / "old.txt"
    existing.write_bytes(b"alpha beta\n")
    turn = [
        update("tool_call", toolCallId="t1", title="Write hello.txt", kind="edit", status="pending",
               locations=[{"path": target}],
               content=[{"type": "diff", "path": target, "oldText": None, "newText": "hello\n"}]),
        ask({"toolCallId": "t1"}),
        {"request": "fs/write_text_file", "params": {"path": target, "content": "hello\n"}},
        update("tool_call_update", toolCallId="t1", status="completed"),
        ask({"toolCallId": "t2", "kind": "edit",
             "content": [{"type": "diff", "path": str(existing), "oldText": "alpha", "newText": "ALPHA"}]}),
        {"request": "fs/write_text_file", "params": {"path": str(existing), "content": "ALPHA beta\n"}},
        {"request": "fs/write_text_file", "params": {"path": target, "content": "changed\n"}},
    ]
    adapter, log = scripted(tmp_path, turn=turn)
    host = RecordingHost()
    out = run_async(collect(adapter, session, make_task(), host))

    assert [(check.tool_name, check.arguments.get("content")) for check in host.checks] == [
        ("write", "hello\n"), ("edit", None), ("write", "changed\n"),
    ]
    assert all("error" not in reply for reply in replies(log))
    assert existing.read_bytes() == b"ALPHA beta\n"
    assert Path(target).read_bytes() == b"changed\n"
    assert [(item.tool_name, item.is_error) for item in host.settlements] == [
        ("write", False), ("edit", False), ("write", False),
    ]
    tools = [event.payload for event in out if event.type.value == "activity.updated" and event.payload.kind == "tool"]
    assert [(tool.name, tool.status) for tool in tools][:2] == [("write", "running"), ("write", "succeeded")]


def test_updates_become_events_and_the_policy_rides_on_the_system_prompt(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    turn = [
        update("current_mode_update", currentModeId="auto"),
        update("agent_thought_chunk", content={"type": "text", "text": "Thinking it over."}),
        update("plan", entries=[
            {"content": "Read the file", "priority": "high", "status": "in_progress"},
            {"content": "Answer", "priority": "low", "status": "pending"},
        ]),
        update("agent_message_chunk", content={"type": "text", "text": "Hel"}),
        update("tool_call", toolCallId="f1", title="Fetch docs", kind="fetch", status="completed"),
        update("agent_message_chunk", content={"type": "text", "text": "lo"}),
        update("usage_update", used=10, size=100),
    ]
    adapter, log = scripted(tmp_path, turn=turn, mode="auto", usage={"inputTokens": 12, "outputTokens": 5})
    host = RecordingHost()
    out = run_async(collect(adapter, session, make_task("summarize"), host))
    assert [e.payload.operation_id for e in out if e.type == "activity.updated" and e.payload.operation_id] == ["f1"]

    init, = sent(log, "initialize")
    assert init["clientCapabilities"] == {
        "fs": {"readTextFile": True, "writeTextFile": True}, "terminal": False, "elicitation": {"form": {}},
    }
    new, = sent(log, "session/new")
    assert new["_meta"] == {"antigravity": {"systemPrompt": {"append": "Test policy."}}}
    assert new["cwd"] == str(session.workspace) and new["mcpServers"] == []
    assert sent(log, "session/set_mode") == [{"sessionId": "sess-new", "modeId": "default"}] * 2
    prompt, = sent(log, "session/prompt")
    assert prompt["prompt"] == [{"type": "text", "text": "<shinsekai-task>\nsummarize\n</shinsekai-task>"}]
    assert sent(log, "session/close") == [{"sessionId": "sess-new"}]
    assert host.tool_calls[0].arguments == {
        "steps": [{"title": "Read the file", "status": "in_progress"}, {"title": "Answer", "status": "pending"}]
    }
    seen = kinds(out)
    assert seen[0] == "activity.updated" and out[0].payload.name == "starting" and out[0].payload.status == "succeeded"
    assert "thinking.delta" in seen and seen.count("message.completed") == 2 and "usage.updated" in seen
    completion = out[-1].payload
    assert seen[-1] == "task.completed" and completion.status == "succeeded"
    assert completion.result.summary == "lo" and completion.result.data["usage"]["total_tokens"] == 17
    assert session.marker["hasRun"] is True
    saved = json.loads((session.root / "binding.json").read_text(encoding="utf-8"))
    assert saved["external"] == {"sessionId": "sess-new"}


@pytest.mark.parametrize(
    ("scenario", "status", "code"),
    [
        ({"stop": "end_turn"}, "succeeded", None),
        ({"stop": "cancelled"}, "cancelled", None),
        ({"stop": "max_tokens"}, "failed", "LIMIT_EXCEEDED"),
        ({"stop": "max_turn_requests"}, "failed", "LIMIT_EXCEEDED"),
        ({"stop": "refusal"}, "failed", "BACKEND_UNAVAILABLE"),
        ({"prompt_error": {"code": -32603, "message": "Quota exhausted"}}, "failed", "BACKEND_UNAVAILABLE"),
    ],
)
def test_stop_reasons_become_completions(tmp_path, run_async, scenario, status, code):
    session = make_session(tmp_path, "antigravity")
    turn = [update("agent_message_chunk", content={"type": "text", "text": "Done."})]
    adapter, _ = scripted(tmp_path, turn=turn, **scenario)
    out = run_async(collect(adapter, session, make_task(), RecordingHost()))
    completion = out[-1].payload
    assert out[-1].type.value == "task.completed" and completion.status == status
    assert (completion.error.code if completion.error else None) == code
    if "prompt_error" in scenario:
        assert "Quota exhausted" in completion.error.message


def test_the_saved_conversation_is_resumed_or_refused(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    first, first_log = scripted(tmp_path, new_session="sess-1")
    run_async(collect(first, session, make_task(), RecordingHost()))
    assert session.state["sessionId"] == "sess-1"

    second, second_log = scripted(tmp_path, resumable=["sess-1"], new_session="sess-other")
    run_async(collect(second, session, make_task("again"), RecordingHost()))
    resumed, = sent(second_log, "session/resume")
    assert resumed["sessionId"] == "sess-1"
    assert resumed["_meta"]["antigravity"]["systemPrompt"]["append"] == "Test policy."
    assert sent(second_log, "session/new") == [] and sent(second_log, "session/prompt")[0]["sessionId"] == "sess-1"

    third, third_log = scripted(tmp_path, resumable=[], new_session="sess-2")
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(third, session, make_task("once more"), RecordingHost()))
    assert caught.value.error.code == "SESSION_RESUME_UNAVAILABLE"
    assert len(sent(third_log, "session/resume")) == 1
    assert sent(third_log, "session/new") == sent(third_log, "session/prompt") == []
    assert session.state["sessionId"] == "sess-1"


def test_the_agent_ending_early_is_worker_lost(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    turn = [update("agent_message_chunk", content={"type": "text", "text": "Starting"}), {"exit": 3}]
    adapter, _ = scripted(tmp_path, turn=turn)
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert caught.value.error.code == "WORKER_LOST"
    assert session.marker["hasRun"] is True


@pytest.mark.parametrize(
    "scenario",
    [
        {"new_error": {"code": -32000, "message": "Authentication required"}},
        {"prompt_error": {"code": -32603, "message": "Please sign in again"}},
    ],
)
def test_sign_in_problems_ask_the_user_to_sign_in(tmp_path, run_async, scenario):
    session = make_session(tmp_path, "antigravity")
    adapter, _ = scripted(tmp_path, **scenario)
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert caught.value.error.code == "AUTH_REQUIRED"


def test_cancel_tells_the_agent_and_stops_it(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    turn = [update("agent_message_chunk", content={"type": "text", "text": "Working"}), {"wait_cancel": True}]
    adapter, log = scripted(tmp_path, turn=turn)
    task = make_task()

    async def scenario():
        events = ExternalEvents(task.attempt_id)
        out = []
        try:
            async for event in adapter.run(session, task, RecordingHost(), events, GateBridge(RecordingHost(), task)):
                out.append(event)
                if event.type.value == "message.delta":
                    await adapter.cancel()
        except AgentRequestError as exc:
            out.append(exc.error.code)
        finally:
            await adapter.close()
            await adapter.close()  # Idempotent.
        return out

    out = run_async(scenario())
    assert sent(log, "session/cancel") == [{"sessionId": "sess-new"}]
    last = out[-1]
    assert last == "WORKER_LOST" or last.payload.status == "cancelled"
    assert adapter.process.process.returncode is not None
