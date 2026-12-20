"""Claude Code adapter against a scripted stand-in for the ``claude`` program."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

import pytest

from ai.agent.backends.external.claude_code import STATE_KEY, ClaudeCodeAdapter
from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from core.agent.ipc import fault
from sdk.agent import AgentInputAnswer, AgentNativeToolVerdict, AgentRequestError

from external_agent_doubles import RecordingHost, collect, make_session, make_task

FAKE = Path(__file__).with_name("fake_claude_cli.py")


class FakeClaudeAdapter(ClaudeCodeAdapter):
    def program(self, session):
        return [sys.executable, str(FAKE)]


class CanonicalHost(RecordingHost):
    """Allows calls and pins them to a canonical path, adding a search filter like the real gate."""

    async def check_native_tool(self, request):
        verdict = await super().check_native_tool(request)
        if not verdict.allow or "path" not in request.arguments and request.tool_name not in ("grep", "find"):
            return verdict
        arguments = {**request.arguments, "path": f"C:\\real\\{request.tool_name}"}
        if request.tool_name == "grep":
            arguments["glob"] = "!{.env}"
        return AgentNativeToolVerdict(call_id=request.call_id, allow=True, arguments=arguments)


class AnsweringHost(RecordingHost):
    """Answers the task card's questions in turn; ``None`` means the user could not be asked."""

    def __init__(self, replies: list, verdicts: dict[str, bool] | None = None) -> None:
        super().__init__(verdicts)
        self.replies = list(replies)

    async def request_input(self, request):
        self.inputs.append(request)
        reply = self.replies.pop(0)
        if reply is None:
            raise fault("INPUT_EXPIRED", "The question expired")
        return AgentInputAnswer(input_request_id=request.input_request_id, value=reply)


@pytest.fixture
def script(monkeypatch, tmp_path):
    """Sets the stand-in's script; returns a reader for what it logged."""
    log = tmp_path / "fake-claude.jsonl"
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(log))

    def configure(*steps: dict, start: str = "ok"):
        monkeypatch.setenv("FAKE_CLAUDE_SCRIPT", json.dumps({"start": start, "steps": list(steps)}))
        return lambda: [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]

    return configure


def tool(call_id: str, name: str, tool_input: dict, **extra) -> dict:
    return {"tool": {"id": call_id, "name": name, "input": tool_input}, **extra}


def answers(entries: list[dict]) -> dict:
    """What the adapter answered to each of the stand-in's requests, by request id."""
    out = {}
    for entry in entries:
        message = entry.get("in", {})
        if message.get("type") == "control_response":
            out[message["response"]["request_id"]] = message["response"]
    return out


def hook_outputs(entries: list[dict]) -> list[dict]:
    """Each hook answer's decision; ``{}`` where the hook left the call to Claude Code."""
    return [answer["response"].get("hookSpecificOutput", {}) for answer in answers(entries).values()]


def kinds(events) -> list[str]:
    return [event.type.value for event in events]


def tool_activities(events) -> list[tuple[str, str, str]]:
    return [
        (event.payload.activity_id.rsplit(":", 1)[-1], event.payload.name, event.payload.status)
        for event in events
        if event.type.value == "activity.updated" and event.payload.kind == "tool"
    ]


def test_tool_calls_reach_the_gate_mapped_and_run_with_the_checked_input(run_async, tmp_path, script):
    entries = script(
        tool("t1", "Read", {"file_path": "notes.txt", "limit": 5}),
        tool("t2", "Grep", {"pattern": "TODO", "path": "src", "output_mode": "content"}),
        tool("t3", "Glob", {"pattern": "**/*.py"}),
        tool("t4", "Edit", {"file_path": "a.py", "old_string": "a", "new_string": "b"}),
        tool("t5", "MultiEdit", {"file_path": "b.py", "edits": [{"old_string": "x", "new_string": "y"}]}),
        tool("t6", "Write", {"file_path": "c.txt", "content": "hello"}),
        tool("t7", "Bash", {"command": "git status", "run_in_background": True}),
        tool("t8", "PowerShell", {"command": "Get-ChildItem"}),
        {"result": {"result": "done"}},
    )
    host = CanonicalHost()
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    assert [(check.call_id, check.tool_name, check.arguments) for check in host.checks] == [
        ("t1", "read", {"path": "notes.txt"}),
        ("t2", "grep", {"pattern": "TODO", "path": "src"}),
        ("t3", "find", {"pattern": "**/*.py"}),
        ("t4", "edit", {"path": "a.py", "edits": [{"oldText": "a", "newText": "b"}]}),
        ("t5", "edit", {"path": "b.py", "edits": [{"oldText": "x", "newText": "y"}]}),
        ("t6", "write", {"path": "c.txt", "content": "hello"}),
        ("t7", "bash", {"command": "git status"}),
        ("t8", "powershell", {"command": "Get-ChildItem"}),
    ]
    outputs = hook_outputs(entries())
    assert all(output["permissionDecision"] == "allow" for output in outputs)
    updated = [output["updatedInput"] for output in outputs]
    assert updated[0] == {"file_path": "C:\\real\\read", "limit": 5}
    assert updated[1] == {"pattern": "TODO", "path": "C:\\real\\grep", "output_mode": "content", "glob": "!{.env}"}
    assert updated[2] == {"pattern": "**/*.py", "path": "C:\\real\\find"}
    assert updated[5] == {"file_path": "C:\\real\\write", "content": "hello"}
    assert updated[6] == {"command": "git status"}  # Runs in the foreground, where its check settles.
    running = [entry[1] for entry in tool_activities(events) if entry[2] == "running"]
    assert running == ["read", "grep", "find", "edit", "edit", "write", "bash", "powershell"]
    assert [item.call_id for item in host.settlements] == ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]


def test_a_refused_gated_call_is_denied_to_the_program_and_never_settled(run_async, tmp_path, script):
    entries = script(tool("t1", "Bash", {"command": "rm -rf build"}), {"result": {"result": "blocked"}})
    host = RecordingHost({"bash": False})
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    [output] = hook_outputs(entries())
    assert output["permissionDecision"] == "deny" and "updatedInput" not in output
    assert output["permissionDecisionReason"] == "The user did not allow this"
    assert [check.tool_name for check in host.checks] == ["bash"]
    assert host.settlements == []
    assert ("t1", "bash", "failed") in tool_activities(events)


def test_other_tools_are_left_to_claude_codes_own_rules(run_async, tmp_path, script):
    entries = script(
        tool("t1", "WebFetch", {"url": "https://example.com/docs", "prompt": "summarize"}),
        tool("t2", "mcp__files__read_file", {"name": "notes"}, asks=True),
        tool("t3", "Skill", {"skill": "pdf"}, error=True),
        tool("t4", "WebSearch", {"query": "python   asyncio\nwait_for"}, via="permission"),
        {"result": {"result": "looked it up"}},
    )
    host = RecordingHost()
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    replies = list(answers(entries()).values())
    assert [reply["response"] for reply in replies] == [
        {},  # WebFetch: no opinion from the hook, and Claude Code's own rules let it run.
        {},  # The MCP tool: no opinion, then Claude Code's own rules ask; the user's level allows it.
        {"behavior": "allow", "updatedInput": {"name": "notes"}},
        {},
        {"behavior": "allow", "updatedInput": {"query": "python   asyncio\nwait_for"}},
    ]
    # Only what Claude Code wants confirmed is put to the user's permission level.
    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("external_step", {"agent": "Claude Code", "tool": "mcp__files__read_file", "target": "notes"}),
        ("external_step", {"agent": "Claude Code", "tool": "WebSearch", "target": "python asyncio wait_for"}),
    ]
    assert host.settlements == []
    assert [entry for entry in tool_activities(events) if entry[2] != "running"] == [
        ("t1", "WebFetch", "succeeded"),
        ("t2", "mcp__files__read_file", "succeeded"),
        ("t3", "Skill", "failed"),
        ("t4", "WebSearch", "succeeded"),
    ]
    targets = [event.payload.target for event in events if event.type.value == "activity.updated"]
    assert "https://example.com/docs" in targets and "notes" in targets and "pdf" in targets
    assert "python asyncio wait_for" in targets  # One line.


def test_a_step_the_user_does_not_confirm_is_refused(run_async, tmp_path, script):
    entries = script(
        tool("t1", "mcp__mail__send", {"to": "someone"}, asks=True),
        tool("t2", "TodoWrite", {"todos": [{"content": "Send", "status": "pending"}]}, via="permission"),
        tool("t3", "WebFetch", {"url": "https://example.com"}),
        {"result": {"result": "not sent"}},
    )
    host = RecordingHost({"external_step": False})
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    replies = [reply["response"] for reply in answers(entries()).values()]
    assert replies == [
        {},
        {"behavior": "deny", "message": "The user did not allow this step", "interrupt": False},
        {"behavior": "allow", "updatedInput": {"todos": [{"content": "Send", "status": "pending"}]}},
        {},  # Not asked about by Claude Code, so not put to the user.
    ]
    assert [(check.tool_name, check.arguments["tool"]) for check in host.checks] == [
        ("external_step", "mcp__mail__send")
    ]
    assert ("t1", "mcp__mail__send", "failed") in tool_activities(events)
    assert ("t3", "WebFetch", "succeeded") in tool_activities(events)


QUESTIONS = [
    {
        "header": "Format",
        "question": "Which format?",
        "options": [{"label": "JSON", "description": "Machine readable"}, {"label": "YAML", "description": "x" * 100}],
        "multiSelect": False,
    },
    {
        "question": "Which parts?",
        "options": [{"label": "API"}, {"label": "CLI"}, {"label": "Docs", "description": "The manual"}],
        "multiSelect": True,
    },
]


def test_claude_codes_questions_are_put_to_the_user(run_async, tmp_path, script):
    entries = script(
        tool("t1", "AskUserQuestion", {"questions": QUESTIONS}),
        tool("t2", "AskUserQuestion", {"questions": QUESTIONS[:1]}, via="permission"),
        {"result": {"result": "asked"}},
    )
    host = AnsweringHost(["o2", "1, docs，all of them", "o1"])
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    single, multi, again = host.inputs
    assert single.kind == "question" and single.question == "Format: Which format?"
    assert [(option.value, option.label) for option in single.options] == [
        ("o1", "JSON — Machine readable"),
        ("o2", "YAML"),  # A long description is left out.
    ]
    assert multi.options == ()  # The card cannot pick several; the reply is typed.
    assert multi.question == "Which parts?\n1. API\n2. CLI\n3. Docs — The manual"
    replies = [reply["response"] for reply in answers(entries()).values()]
    assert replies[0]["hookSpecificOutput"]["permissionDecision"] == "allow"
    assert replies[0]["hookSpecificOutput"]["updatedInput"] == {
        "questions": QUESTIONS,
        "answers": {"Which format?": "YAML", "Which parts?": "API, Docs, all of them"},
    }
    assert replies[1] == {
        "behavior": "allow",
        "updatedInput": {"questions": QUESTIONS[:1], "answers": {"Which format?": "JSON"}},
    }
    assert host.checks == [] and again.question == single.question
    assert ("t1", "AskUserQuestion", "running") in tool_activities(events)
    assert "Which format?" in [event.payload.target for event in events if event.type.value == "activity.updated"]


def test_a_question_that_cannot_be_asked_is_refused(run_async, tmp_path, script):
    entries = script(tool("t1", "AskUserQuestion", {"questions": QUESTIONS}), {"result": {"result": "x"}})
    host = AnsweringHost(["o1", None])
    run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    [output] = hook_outputs(entries())
    assert output == {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": "The user could not be asked",
    }


@pytest.mark.parametrize("allowed", [True, False])
def test_leaving_plan_mode_is_put_to_the_users_permission_level(run_async, tmp_path, script, allowed):
    plan = "\n## Refactor   the parser\n\n1. Split the module\n"
    entries = script(tool("t1", "ExitPlanMode", {"plan": plan}, asks=True), {"result": {"result": "planned"}})
    host = RecordingHost({"external_step": allowed})
    run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("external_step", {"agent": "Claude Code", "tool": "ExitPlanMode", "target": "Refactor the parser"})
    ]
    hook, prompt = [reply["response"] for reply in answers(entries()).values()]
    assert hook == {}  # The hook leaves it to Claude Code, which asks.
    if allowed:
        assert prompt == {"behavior": "allow", "updatedInput": {"plan": plan}}
    else:
        assert prompt == {"behavior": "deny", "message": "The user did not allow this step", "interrupt": False}


def test_calls_are_settled_when_their_result_comes(run_async, tmp_path, script):
    script(
        tool("t1", "Read", {"file_path": "a.txt"}),
        tool("t2", "Bash", {"command": "pytest"}, error=True),
        tool("t3", "Read", {"file_path": "b.txt"}, parent="agent-1"),
        {"result": {"result": "ok"}},
    )
    host = RecordingHost()
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    assert [(item.call_id, item.tool_name, item.is_error) for item in host.settlements] == [
        ("t1", "read", False),
        ("t2", "bash", True),
        ("t3", "read", False),
    ]
    finished = [entry for entry in tool_activities(events) if entry[2] != "running"]
    assert finished == [("t1", "read", "succeeded"), ("t2", "bash", "failed"), ("t3", "read", "succeeded")]


def test_the_agents_todo_list_becomes_the_plan(run_async, tmp_path, script):
    todos = [
        {"content": "Read the file", "status": "in_progress", "activeForm": "Reading"},
        {"content": "Answer", "status": "pending", "activeForm": "Answering"},
    ]
    created = "Task #4 created successfully: Fix the test"
    entries = script(
        tool("t1", "TodoWrite", {"todos": todos}),
        tool("t2", "TaskCreate", {"subject": "Fix the test", "description": "x"}, output=created),
        tool("t3", "TaskUpdate", {"taskId": "4", "status": "completed"}, output="Updated task #4 status"),
        tool("t4", "Agent", {"description": "Look around", "prompt": "find", "run_in_background": True}),
        {"result": {"result": "planned"}},
    )
    host = RecordingHost()
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    assert host.checks == []
    assert [call.arguments["steps"] for call in host.tool_calls] == [
        [{"title": "Read the file", "status": "in_progress"}, {"title": "Answer", "status": "pending"}],
        [{"title": "Fix the test", "status": "pending"}],
        [{"title": "Fix the test", "status": "completed"}],
    ]
    assert hook_outputs(entries()) == [{}, {}, {}, {}]  # Claude Code's own rules decide these.
    assert [entry[1] for entry in tool_activities(events)] == ["Agent", "Agent"]  # Bookkeeping is not shown.


def test_streamed_words_become_events_and_the_result_gives_usage(run_async, tmp_path, script):
    def stream(event: dict) -> dict:
        return {"emit": {"type": "stream_event", "event": event, "parent_tool_use_id": None}}

    def delta(kind: str, field: str, text: str) -> dict:
        return stream({"type": "content_block_delta", "index": 0, "delta": {"type": kind, field: text}})

    whole = {
        "type": "assistant",
        "message": {"id": "msg_1", "role": "assistant", "content": [{"type": "text", "text": "Hello world"}]},
        "parent_tool_use_id": None,
    }
    subagent = {**delta("text_delta", "text", "!")["emit"], "parent_tool_use_id": "agent-1"}
    usage = {"input_tokens": 10, "cache_creation_input_tokens": 5, "cache_read_input_tokens": 20, "output_tokens": 7}
    script(
        stream({"type": "message_start", "message": {"id": "msg_1", "role": "assistant"}}),
        delta("thinking_delta", "thinking", "Let me look at the files first. " * 4),
        delta("text_delta", "text", "Hello"),
        delta("text_delta", "text", " world"),
        {"emit": subagent},
        {"emit": whole},
        {"result": {"result": "Hello world", "stop_reason": "end_turn", "usage": usage, "total_cost_usd": 0.25}},
    )
    session = make_session(tmp_path, "claude")
    events = run_async(collect(FakeClaudeAdapter(), session, make_task(), RecordingHost()))

    assert events[0].type.value == "activity.updated" and events[0].payload.status == "succeeded"
    assert "thinking.delta" in kinds(events)
    assert "".join(event.payload.delta for event in events if event.type.value == "message.delta") == "Hello world"
    assert [event.payload.text for event in events if event.type.value == "message.completed"] == ["Hello world"]
    usage = [event.payload for event in events if event.type.value == "usage.updated"][-1]
    assert (usage.input_tokens, usage.output_tokens, usage.total_tokens, usage.cost) == (35, 7, 42, 0.25)
    final = events[-1]
    assert final.type.value == "task.completed" and final.payload.status == "succeeded"
    assert final.payload.result.summary == "Hello world"
    assert final.payload.result.data["stopReason"] == "end_turn"
    assert session.has_run


def test_whole_messages_are_used_when_no_deltas_came(run_async, tmp_path, script):
    message = {
        "type": "assistant",
        "message": {
            "id": "msg_9",
            "role": "assistant",
            "content": [{"type": "thinking", "thinking": "Checking."}, {"type": "text", "text": "All good."}],
        },
        "parent_tool_use_id": None,
    }
    script({"emit": message}, {"result": {"result": "All good."}})
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), RecordingHost()))

    assert "thinking.delta" in kinds(events)
    assert [event.payload.text for event in events if event.type.value == "message.completed"] == ["All good."]
    assert events[-1].payload.result.summary == "All good."


def test_the_conversation_is_kept_and_resumed_by_the_next_task(run_async, tmp_path, script):
    entries = script({"result": {"result": "first"}})
    session = make_session(tmp_path, "claude")
    run_async(collect(FakeClaudeAdapter(), session, make_task(), RecordingHost()))
    first = entries()
    argv = first[0]["argv"]
    conversation = argv[argv.index("--session-id") + 1]
    assert session.state[STATE_KEY] == conversation and "--resume" not in argv
    saved = json.loads((session.root / "binding.json").read_text(encoding="utf-8"))
    assert saved["external"][STATE_KEY] == conversation and saved["hasRun"] is True
    assert {"policy": "Test policy."} in first
    assert os.path.samefile(first[0]["cwd"], session.workspace)
    # The user's own setup loads; only Claude Code's questions are switched off.
    assert not {"--setting-sources", "--strict-mcp-config", "--disable-slash-commands", "--disallowedTools"} & set(argv)
    assert argv[argv.index("--permission-prompt-tool") + 1] == "stdio"
    user = next(entry["in"] for entry in first if entry.get("in", {}).get("type") == "user")
    assert user["session_id"] == conversation and "<shinsekai-task>" in user["message"]["content"]

    (tmp_path / "fake-claude.jsonl").unlink()
    run_async(collect(FakeClaudeAdapter(), session, make_task("next"), RecordingHost()))
    argv = entries()[0]["argv"]
    assert argv[argv.index("--resume") + 1] == conversation and "--session-id" not in argv


def test_a_program_that_stops_without_a_result_is_lost(run_async, tmp_path, script):
    script(tool("t1", "Read", {"file_path": "a.txt"}), {"exit": 3})
    with pytest.raises(AgentRequestError) as error:
        run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), RecordingHost()))
    assert error.value.error.code == "WORKER_LOST"


@pytest.mark.parametrize(
    ("result", "code"),
    [
        ({"is_error": True, "result": "Invalid API key · Please run /login"}, "AUTH_REQUIRED"),
        ({"is_error": True, "result": "Credit balance is too low"}, "LIMIT_EXCEEDED"),
        ({"subtype": "error_during_execution", "is_error": True, "errors": ["boom"]}, "BACKEND_UNAVAILABLE"),
    ],
)
def test_a_failed_result_fails_the_task(run_async, tmp_path, script, result, code):
    script({"result": result})
    events = run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), RecordingHost()))
    completion = events[-1].payload
    assert events[-1].type.value == "task.completed"
    assert completion.status == "failed" and completion.error.code == code


@pytest.mark.parametrize(
    ("start", "code"), [("missing", "SESSION_RESUME_UNAVAILABLE"), ("refuse", "BACKEND_UNAVAILABLE")]
)
def test_startup_failures_have_clear_codes(run_async, tmp_path, script, start, code):
    script(start=start)
    session = make_session(tmp_path, "claude")
    with pytest.raises(AgentRequestError) as error:
        run_async(collect(FakeClaudeAdapter(), session, make_task(), RecordingHost()))
    assert error.value.error.code == code and not session.has_run


def test_permission_requests_use_the_gate_and_unknown_requests_get_an_error(run_async, tmp_path, script):
    entries = script(
        tool("t1", "Write", {"file_path": "out.txt", "content": "x"}, via="permission"),
        tool("t2", "Bash", {"command": "curl x"}, via="permission"),
        {"control": {"subtype": "mcp_message", "server_name": "x", "message": {}}},
        {"result": {"result": "ok"}},
    )
    host = CanonicalHost({"bash": False})
    run_async(collect(FakeClaudeAdapter(), make_session(tmp_path, "claude"), make_task(), host))

    replies = list(answers(entries()).values())
    assert replies[0]["response"] == {
        "behavior": "allow",
        "updatedInput": {"file_path": "C:\\real\\write", "content": "x"},
    }
    assert replies[1]["response"] == {
        "behavior": "deny",
        "message": "The user did not allow this",
        "interrupt": False,
    }
    assert replies[2]["subtype"] == "error"
    assert [check.tool_name for check in host.checks] == ["write", "bash"]


def test_cancel_interrupts_the_turn_and_ends_the_program(run_async, tmp_path, script):
    entries = script({"wait": "interrupt"})
    adapter = FakeClaudeAdapter()
    session, task, host = make_session(tmp_path, "claude"), make_task(), RecordingHost()

    async def scenario():
        stream = adapter.run(session, task, host, ExternalEvents(task.attempt_id), GateBridge(host, task))
        out = [await stream.__anext__()]
        cancelling = asyncio.create_task(adapter.cancel())
        try:
            async for event in stream:
                out.append(event)
        except AgentRequestError as exc:
            out.append(exc.error.code)
        await cancelling
        process = adapter.process.process
        await adapter.close()
        return out, process.returncode

    out, returncode = run_async(scenario())
    assert returncode is not None
    assert out[-1] == "WORKER_LOST" or out[-1].payload.status == "cancelled"
    sent = [entry["in"] for entry in entries() if entry.get("in", {}).get("type") == "control_request"]
    requests = [message["request"]["subtype"] for message in sent]
    assert requests == ["initialize", "interrupt"]
