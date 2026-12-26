"""Codex through its app server, played by ``fake_codex_server.py``."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from ai.agent.backends.external.codex import CodexAdapter
from ai.agent.backends.external.codex_items import chosen, error_code, hunk_edits, picked, shell_call
from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from ai.agent.backends.external.session import task_prompt
from core.agent.ipc import fault
from sdk.agent import AgentInputAnswer, AgentNativeToolVerdict, AgentRequestError

from external_agent_doubles import RecordingHost, collect, make_session, make_task

FAKE = Path(__file__).with_name("fake_codex_server.py")
THREAD, TURN = "thread-1", "turn-1"
UPDATE_DIFF = (
    "@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n"
    "@@ -9,2 +9,2 @@\n nine\n-ten\n\\ No newline at end of file\n+TEN\n\\ No newline at end of file\n"
)


def notify(method: str, **params) -> dict:
    return {"send": {"method": method, "params": {"threadId": THREAD, **params}}}


def ask(request_id: int, method: str, **params) -> dict:
    return {"send": {"id": request_id, "method": method, "params": {"threadId": THREAD, "turnId": TURN, **params}}}


def started(item: dict) -> dict:
    return notify("item/started", turnId=TURN, item=item, startedAtMs=1)


def completed(item: dict, **changes) -> dict:
    return notify("item/completed", turnId=TURN, item={**item, **changes}, completedAtMs=2)


def turn_done(status: str = "completed", error: dict | None = None) -> dict:
    return notify("turn/completed", turn={"id": TURN, "status": status, "error": error, "items": []})


def play(tmp_path: Path, monkeypatch, steps: list, name: str = "run", **extra) -> Path:
    scenario = tmp_path / f"{name}.json"
    scenario.write_text(json.dumps({"thread": THREAD, "steps": steps, **extra}), encoding="utf-8")
    log = tmp_path / f"{name}.jsonl"
    monkeypatch.setenv("FAKE_CODEX_SCENARIO", str(scenario))
    monkeypatch.setenv("FAKE_CODEX_LOG", str(log))
    return log


def received(log: Path) -> list[dict]:
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]


def request(log: Path, method: str) -> dict:
    return next(message["params"] for message in received(log) if message.get("method") == method)


def answer(log: Path, request_id: int) -> dict:
    return next(m for m in received(log) if m.get("id") == request_id and "method" not in m)


def command(item_id: str, text: str) -> dict:
    return {"type": "commandExecution", "id": item_id, "command": text, "commandActions": [], "status": "inProgress"}


def patch(item_id: str, *changes: dict) -> dict:
    return {"type": "fileChange", "id": item_id, "changes": list(changes), "status": "inProgress"}


def tool_states(events) -> dict:
    return {
        event.payload.activity_id.split(":tool:")[1]: event.payload.status
        for event in events
        if event.type.value == "activity.updated" and ":tool:" in event.payload.activity_id
    }


def tool_shown(events) -> dict:
    return {
        event.payload.activity_id.split(":tool:")[1]: (event.payload.name, event.payload.target)
        for event in events
        if event.type.value == "activity.updated" and ":tool:" in event.payload.activity_id
    }


class ScriptedHost(RecordingHost):
    """Answers questions with ``replies`` in order (an error is raised), refuses the named
    calls and decides ``external_step`` checks with ``steps`` in order."""

    def __init__(self, replies=(), refuse=(), steps=()) -> None:
        super().__init__()
        self.replies, self.refuse, self.steps = list(replies), set(refuse), list(steps)

    async def check_native_tool(self, request):
        verdict = await super().check_native_tool(request)
        refused = request.call_id in self.refuse
        if request.tool_name == "external_step" and self.steps:
            refused = not self.steps.pop(0)
        if refused:
            return AgentNativeToolVerdict(call_id=request.call_id, allow=False, reason="The user did not allow this")
        return verdict

    async def request_input(self, request):
        self.inputs.append(request)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return AgentInputAnswer(input_request_id=request.input_request_id, value=reply)


def test_command_approvals_go_through_the_gate(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    other = tmp_path / "other dir"
    rm, remove = command("cmd-1", "/bin/bash -lc 'rm -rf build'"), command("cmd-2", "pwsh -Command x")
    shell = "'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' -NoProfile -Command 'Remove-Item x'"
    log = play(tmp_path, monkeypatch, [
        started(rm),
        ask(7, "item/commandExecution/requestApproval", itemId="cmd-1", command=rm["command"],
            cwd=str(session.workspace), startedAtMs=1),
        {"await": 7},
        completed(rm, status="completed", exitCode=0),
        started(remove),
        ask(8, "item/commandExecution/requestApproval", itemId="cmd-2", command=shell, cwd=str(other), startedAtMs=1),
        {"await": 8},
        completed(remove, status="declined"),
        turn_done(),
    ])
    host = RecordingHost({"powershell": False})
    events = run_async(collect(CodexAdapter(), session, make_task(), host))

    assert [(check.call_id, check.tool_name, check.arguments) for check in host.checks] == [
        ("cmd-1", "bash", {"command": "rm -rf build"}),
        ("cmd-2", "powershell", {"command": f"Set-Location -LiteralPath '{other}'; Remove-Item x"}),
    ]
    assert answer(log, 7)["result"] == {"decision": "accept"}
    assert answer(log, 8)["result"] == {"decision": "decline"}
    assert [(item.call_id, item.tool_name, item.is_error) for item in host.settlements] == [("cmd-1", "bash", False)]
    assert tool_states(events) == {"cmd-1": "succeeded", "cmd-2": "failed"}
    assert events[-1].type.value == "task.completed" and events[-1].payload.status == "succeeded"


def test_file_changes_become_gate_edits_writes_and_commands(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    old, new = str(session.workspace / "a.txt"), str(session.workspace / "it's new.txt")
    update = {"path": old, "kind": {"type": "update", "move_path": None}, "diff": UPDATE_DIFF}
    add = {"path": new, "kind": {"type": "add"}, "diff": "hello\n"}
    both, gone = patch("patch-1", update, add), patch("patch-2", {"path": old, "kind": {"type": "delete"}, "diff": ""})
    moved = patch("patch-4", {**update, "kind": {"type": "update", "move_path": new}})
    steps = []
    for request_id, item in ((11, both), (12, gone), (14, moved)):
        steps += [started(item), ask(request_id, "item/fileChange/requestApproval", itemId=item["id"], startedAtMs=1),
                  {"await": request_id}]
        steps.append(completed(item, status="declined" if item is moved else "completed"))
    log = play(tmp_path, monkeypatch, [*steps, turn_done()])
    host = ScriptedHost(refuse={"patch-4#1"})
    events = run_async(collect(CodexAdapter(), session, make_task(), host))

    edits = [
        {"oldText": "one\ntwo\nthree\n", "newText": "one\nTWO\nthree\n"},
        {"oldText": "nine\nten", "newText": "nine\nTEN"},
    ]
    quoted_new = new.replace("'", "''")
    assert [(check.call_id, check.tool_name, check.arguments) for check in host.checks] == [
        ("patch-1", "edit", {"path": old, "edits": edits}),
        ("patch-1#1", "write", {"path": new, "content": "hello\n"}),
        ("patch-2", "powershell", {"command": f"Remove-Item -LiteralPath '{old}'"}),
        ("patch-4", "edit", {"path": old, "edits": edits}),
        ("patch-4#1", "powershell", {"command": f"Move-Item -LiteralPath '{old}' -Destination '{quoted_new}'"}),
    ]
    decisions = [answer(log, request_id)["result"]["decision"] for request_id in (11, 12, 14)]
    assert [(check.operation_id, check.more_checks) for check in host.checks] == [
        ("patch-1", True), ("patch-1", False), ("patch-2", False),
        ("patch-4", True), ("patch-4", False),
    ]
    assert decisions == ["accept", "accept", "decline"]
    assert [(item.call_id, item.tool_name, item.is_error) for item in host.settlements] == [
        ("patch-1", "edit", False),
        ("patch-1#1", "write", False),
        ("patch-2", "powershell", False),
        ("patch-4", "edit", True),  # Allowed, but the patch was refused as a whole.
    ]
    assert tool_states(events) == {"patch-1": "succeeded", "patch-2": "succeeded", "patch-4": "failed"}


def test_turn_events_plan_usage_and_thread_settings(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    usage = lambda total, last: {"total": {"inputTokens": total[0], "outputTokens": total[1]},  # noqa: E731
                                 "last": {"inputTokens": last[0], "outputTokens": last[1]}}
    message = {"type": "agentMessage", "id": "m1", "text": ""}
    mcp = {"type": "mcpToolCall", "id": "mcp-1", "server": "node_repl", "tool": "js",
           "arguments": {"code": "1 +\n 1"}, "status": "inProgress"}
    search = {"type": "webSearch", "id": "ws-1", "query": "codex app server"}
    log = play(tmp_path, monkeypatch, [
        notify("turn/plan/updated", turnId=TURN, plan=[{"step": "Read", "status": "completed"},
                                                       {"step": "Fix", "status": "inProgress"},
                                                       {"step": "Test", "status": "pending"}]),
        started({"type": "reasoning", "id": "r1"}),
        notify("item/reasoning/summaryTextDelta", turnId=TURN, itemId="r1", delta="Looking at the file.",
               summaryIndex=0),
        started(message),
        notify("item/agentMessage/delta", turnId=TURN, itemId="m1", delta="Done"),
        notify("item/agentMessage/delta", turnId=TURN, itemId="m1", delta=" now."),
        completed(message, text="Done now."),
        started(mcp),
        completed(mcp, status="completed"),
        started(search),
        completed(search),
        notify("thread/tokenUsage/updated", turnId=TURN, tokenUsage=usage((1100, 60), (100, 60))),
        notify("thread/tokenUsage/updated", turnId=TURN, tokenUsage=usage((1250, 90), (150, 30))),
        notify("thread/tokenUsage/updated", turnId=TURN, tokenUsage=usage((1250, 90), (150, 30))),
        turn_done(),
    ])
    host, task = RecordingHost(), make_task("fix the bug")
    events = run_async(collect(CodexAdapter(), session, task, host))

    assert host.tool_calls[0].arguments == {"steps": [
        {"title": "Read", "status": "completed"},
        {"title": "Fix", "status": "in_progress"},
        {"title": "Test", "status": "pending"},
    ]}
    by_kind = {}
    for event in events:
        by_kind.setdefault(event.type.value, []).append(event.payload)
    assert [piece.delta for piece in by_kind["thinking.delta"]] == ["Looking at the file."]
    assert [piece.delta for piece in by_kind["message.delta"]] == ["Done", " now."]
    assert by_kind["message.completed"][-1].text == "Done now."
    assert tool_shown(events) == {"mcp-1": ("js", "node_repl: 1 + 1"), "ws-1": ("web_search", "codex app server")}
    assert tool_states(events) == {"mcp-1": "succeeded", "ws-1": "succeeded"} and host.checks == []
    completion = events[-1].payload
    assert events[-1].type.value == "task.completed" and completion.status == "succeeded"
    assert completion.result.summary == "Done now."
    assert completion.result.data == {
        "usage": {"input_tokens": 250, "output_tokens": 90, "total_tokens": 340},
        "stopReason": "completed",
    }
    started_with = request(log, "thread/start")
    assert {key: started_with[key] for key in ("cwd", "approvalPolicy", "approvalsReviewer", "sandbox")} == {
        "cwd": str(session.workspace), "approvalPolicy": "untrusted", "approvalsReviewer": "user",
        "sandbox": "danger-full-access",
    }
    assert started_with["developerInstructions"] == "Test policy."
    assert "config" not in started_with  # The user's own plugins, MCP servers and skills load as set up.
    assert request(log, "turn/start")["input"][0]["text"] == task_prompt(task)
    assert session.marker["hasRun"] and session.state["threadId"] == THREAD


def test_follow_up_tasks_resume_the_saved_thread(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    first = play(tmp_path, monkeypatch, [turn_done()], name="first", known_threads=[THREAD])
    run_async(collect(CodexAdapter(), session, make_task(), RecordingHost()))
    second = play(tmp_path, monkeypatch, [turn_done()], name="second", known_threads=[THREAD])
    events = run_async(collect(CodexAdapter(), session, make_task("and then"), RecordingHost()))

    assert request(first, "thread/start")["cwd"] == str(session.workspace)
    resumed = request(second, "thread/resume")
    assert resumed["threadId"] == THREAD and resumed["approvalPolicy"] == "untrusted"
    assert not any(message.get("method") == "thread/start" for message in received(second))
    assert events[-1].payload.status == "succeeded"
    play(tmp_path, monkeypatch, [turn_done()], name="third", known_threads=[])
    with pytest.raises(AgentRequestError) as lost:
        run_async(collect(CodexAdapter(), session, make_task(), RecordingHost()))
    assert lost.value.error.code == "SESSION_RESUME_UNAVAILABLE"


def test_codex_ending_before_the_turn_completes_is_worker_lost(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    play(tmp_path, monkeypatch, [started(command("cmd-1", "ls")), {"exit": 3}])
    with pytest.raises(AgentRequestError) as lost:
        run_async(collect(CodexAdapter(), session, make_task(), RecordingHost()))
    assert lost.value.error.code == "WORKER_LOST"


def test_sign_in_problems_ask_the_user_to_sign_in(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    log = play(tmp_path, monkeypatch, [turn_done()], account={"account": None, "requiresOpenaiAuth": True})
    with pytest.raises(AgentRequestError) as signed_out:
        run_async(collect(CodexAdapter(), session, make_task(), RecordingHost()))
    assert signed_out.value.error.code == "AUTH_REQUIRED" and not session.has_run
    assert not any(message.get("method") == "turn/start" for message in received(log))

    failure = {"message": "unexpected status 401 Unauthorized", "codexErrorInfo": "unauthorized"}
    play(tmp_path, monkeypatch, [turn_done("failed", failure)], name="expired")
    events = run_async(collect(CodexAdapter(), session, make_task(), RecordingHost()))
    completion = events[-1].payload
    assert completion.status == "failed" and completion.error.code == "AUTH_REQUIRED"


def test_questions_and_forms_reach_the_user(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    questions = [
        {"id": "color", "header": "Color", "question": "Which color?", "isOther": True,
         "options": [{"label": "Red", "description": "Warm"}, {"label": "Blue", "description": ""}]},
        {"id": "key", "header": "Key", "question": "Your token?", "isSecret": True},
    ]
    form = {"type": "object", "required": ["count"], "properties": {
        "size": {"type": "string", "title": "Size", "oneOf": [{"const": "s", "title": "Small"},
                                                              {"const": "l", "title": "Large"}]},
        "count": {"type": "integer", "title": "How many"},
        "tags": {"type": "array", "title": "Tags", "items": {"enum": ["a", "b", "c"], "enumNames": ["A", "B", "C"]}},
    }}
    def elicit(request_id: int, **params) -> dict:
        return ask(request_id, "mcpServer/elicitation/request", serverName="srv", message="Fill in", **params)

    log = play(tmp_path, monkeypatch, [
        ask(21, "item/tool/requestUserInput", itemId="q1", isBlocking=True, questions=questions), {"await": 21},
        elicit(23, mode="form", requestedSchema=form), {"await": 23},
        elicit(24, mode="url", url="https://example.test/auth", elicitationId="e"), {"await": 24},
        elicit(25, mode="form", requestedSchema=form), {"await": 25},
        ask(27, "item/commandExecution/requestApproval", itemId="cmd-9", kind="writeStdin", command="y", startedAtMs=1),
        {"await": 27},
        ask(28, "attestation/generate"), {"await": 28},
        turn_done(),
    ])
    replies = ["o2", "s3cret", "o2", "3", "3, a.", "o2", fault("INPUT_EXPIRED", "No answer")]
    host = ScriptedHost(replies=replies)
    run_async(collect(CodexAdapter(), session, make_task(), host))

    assert [(item.question, [(option.value, option.label) for option in item.options]) for item in host.inputs] == [
        ("Color\nWhich color?\nRed: Warm", [("o1", "Red"), ("o2", "Blue")]),  # Buttons only, even with isOther.
        ("Key\nYour token?", []),
        ("srv\nFill in\nSize", [("o1", "Small"), ("o2", "Large")]),
        ("How many", []),
        ("Tags\n1. A\n2. B\n3. C", []),  # Several choices are typed.
        ("srv\nFill in\nhttps://example.test/auth", [("o1", "Accept"), ("o2", "Decline")]),
        ("srv\nFill in\nSize", [("o1", "Small"), ("o2", "Large")]),
    ]
    assert answer(log, 21)["result"] == {"answers": {"color": {"answers": ["Blue"]}, "key": {"answers": ["s3cret"]}}}
    assert answer(log, 23)["result"] == {"action": "accept", "content": {"size": "l", "count": 3, "tags": ["c", "a"]}}
    assert answer(log, 24)["result"] == {"action": "decline"}
    assert answer(log, 25)["result"] == {"action": "decline"}  # The question could not be answered.
    assert answer(log, 27)["result"] == {"decision": "decline"} and host.checks == []
    assert answer(log, 28)["error"]["code"] == -32601


def test_mcp_tool_and_permission_approvals_ask_the_permission_level(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    approval = {"mode": "form", "requestedSchema": {"type": "object", "properties": {}},
                "_meta": {"codex_approval_kind": "mcp_tool_call"}}
    search = {"type": "mcpToolCall", "id": "mcp-1", "server": "srv", "tool": "search",
              "arguments": {"query": "cats"}, "status": "inProgress"}
    fetch = 'Allow the web MCP server to run tool "fetch"?'
    granted = {"fileSystem": {"write": ["C:/out"]}, "network": {"enabled": True}}
    entries = {"fileSystem": {"entries": [{"access": "read", "path": {"type": "path", "path": "D:/data"}}]}}
    network = {"host": "example.test", "protocol": "https"}
    log = play(tmp_path, monkeypatch, [
        started(search),
        ask(31, "mcpServer/elicitation/request", serverName="srv", message="Allow?", **approval), {"await": 31},
        ask(32, "mcpServer/elicitation/request", serverName="web", message=fetch, **approval), {"await": 32},
        ask(33, "item/permissions/requestApproval", itemId="p1", cwd="c", permissions=granted, startedAtMs=1),
        {"await": 33},
        ask(34, "item/permissions/requestApproval", itemId="p2", cwd="c", permissions=entries, startedAtMs=1),
        {"await": 34},
        ask(35, "mcpServer/elicitation/request", serverName="srv", message="Proceed?", mode="form",
            requestedSchema={"type": "object", "properties": {}}), {"await": 35},
        ask(36, "item/commandExecution/requestApproval", itemId="cmd-5", command="curl x", cwd=str(session.workspace),
            networkApprovalContext=network, startedAtMs=1), {"await": 36},
        ask(37, "item/commandExecution/requestApproval", itemId="cmd-6", kind="humanCommand", command="deploy",
            startedAtMs=1), {"await": 37},
        turn_done(),
    ])
    host = ScriptedHost(steps=[True, False, True, False, True, False], replies=[False])
    run_async(collect(CodexAdapter(), session, make_task(), host))

    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("external_step", {"agent": "Codex", "tool": "search", "target": "srv/search: cats"}),
        ("external_step", {"agent": "Codex", "tool": "fetch", "target": f"web: {fetch}"}),
        ("external_step", {"agent": "Codex", "tool": "permissions", "target": "write C:/out; network access"}),
        ("external_step", {"agent": "Codex", "tool": "permissions", "target": "read D:/data"}),
        ("external_step", {"agent": "Codex", "tool": "network", "target": "example.test (https)"}),
        ("external_step", {"agent": "Codex", "tool": "command", "target": "deploy"}),
    ]
    assert answer(log, 31)["result"] == {"action": "accept"}
    assert answer(log, 32)["result"] == {"action": "decline"}
    assert answer(log, 33)["result"] == {"permissions": granted, "scope": "turn"}
    assert answer(log, 34)["result"] == {"permissions": {}, "scope": "turn"}
    assert answer(log, 35)["result"] == {"action": "decline"}
    assert answer(log, 36)["result"] == {"decision": "accept"}
    assert answer(log, 37)["result"] == {"decision": "decline"}
    assert [(item.kind, item.question) for item in host.inputs] == [("confirmation", "srv\nProceed?")]


def test_old_style_approvals_use_the_gate_too(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    new = str(session.workspace / "new.txt")
    log = play(tmp_path, monkeypatch, [
        ask(41, "execCommandApproval", conversationId=THREAD, callId="c1", cwd=str(session.workspace),
            command=["pwsh.exe", "-Command", "Get-Date"], parsedCmd=[]), {"await": 41},
        ask(42, "applyPatchApproval", conversationId=THREAD, callId="c2",
            fileChanges={new: {"type": "add", "content": "hi\n"}}), {"await": 42},
        turn_done(),
    ])
    host = RecordingHost({"write": False})
    run_async(collect(CodexAdapter(), session, make_task(), host))

    assert [(check.call_id, check.tool_name, check.arguments) for check in host.checks] == [
        ("c1", "powershell", {"command": "Get-Date"}),
        ("c2", "write", {"path": new, "content": "hi\n"}),
    ]
    assert answer(log, 41)["result"] == {"decision": "approved"}
    assert answer(log, 42)["result"]["decision"]["denied"]["rejection"]


def test_cancel_interrupts_the_turn_and_stops_codex(tmp_path, monkeypatch, run_async):
    session = make_session(tmp_path, "codex", FAKE)
    log = play(tmp_path, monkeypatch, [notify("turn/started", turn={"id": TURN, "status": "inProgress"})])
    adapter, task, host = CodexAdapter(), make_task(), RecordingHost()

    async def scenario():
        out = []

        async def consume():
            events, gate = ExternalEvents(task.attempt_id), GateBridge(host, task)
            async for event in adapter.run(session, task, host, events, gate):
                out.append(event)

        runner = asyncio.create_task(consume())
        while adapter.turn_id is None:
            await asyncio.sleep(0.02)
        await adapter.cancel()
        try:
            await runner
        except AgentRequestError as exc:
            assert exc.error.code == "WORKER_LOST"  # Stopped before the interrupted turn was read.
        await adapter.close()
        return out

    out = run_async(scenario())
    assert request(log, "turn/interrupt") == {"threadId": THREAD, "turnId": TURN}
    assert adapter.process.process.returncode is not None
    assert not out or out[-1].type.value != "task.completed" or out[-1].payload.status == "cancelled"


def test_commands_diffs_and_errors_are_read_plainly():
    assert shell_call("\"C:\\Program Files\\PowerShell\\7\\pwsh.exe\" -Command 'Get-ChildItem'") == (
        "powershell", "Get-ChildItem"
    )
    assert shell_call("bash -lc 'ls && rm x'") == ("bash", "ls && rm x")
    assert shell_call("bash -c echo hi")[1] == "bash -c echo hi"  # Unclear wrapper: keep it whole.
    assert shell_call("git status")[1] == "git status"
    assert (chosen("o2", 2), chosen("o3", 2), chosen("0", 2), chosen(True, 2)) == (1, None, None, None)
    assert picked("2 , b、1", ["A", "B"]) == [1, 0] and picked("3", ["A", "B"]) is None and picked("", ["A"]) is None
    assert hunk_edits("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\r\n a\r\n-b\r\n+c\r\n") == [
        {"oldText": "a\r\nb\r\n", "newText": "a\r\nc\r\n"}
    ]
    assert hunk_edits("*** Begin Patch\n*** Update File: x\n") is None
    assert error_code({"message": "boom", "codexErrorInfo": {"httpConnectionFailed": {"httpStatusCode": 401}}}) == (
        "AUTH_REQUIRED"
    )
    assert error_code({"message": "slow down", "codexErrorInfo": "usageLimitExceeded"}) == "LIMIT_EXCEEDED"
    assert error_code({"message": "author field missing"}) == "BACKEND_UNAVAILABLE"


def test_only_the_exact_parallel_mcp_call_supplies_the_target():
    from ai.agent.backends.external.codex_items import tool_approval_step

    def item(key, tool):
        return dict(type="mcpToolCall", id=key, server="srv", tool=tool, arguments={"name": key})

    items = {"a": item("a", "copy"), "b": item("b", "move")}
    params = dict(serverName="srv", message="Allow?")
    assert tool_approval_step(dict(params, itemId="a"), items) == ("copy", "srv/copy: a")
    assert tool_approval_step(dict(params, callId="b"), items) == ("move", "srv/move: b")
    assert tool_approval_step(params, items) == ("mcp", "srv: Allow?")
    assert tool_approval_step(dict(params, itemId="gone"), {"b": items["b"]}) == ("mcp", "srv: Allow?")
    assert tool_approval_step(dict(params, itemId="a", callId="b"), items) == ("mcp", "srv: Allow?")


def test_empty_business_form_needs_an_explicit_yes(run_async):
    params = {"message": "Use metric units?", "requestedSchema": {"properties": {}}}
    for value in (True, False, "yes", fault("INPUT_EXPIRED", "expired")):
        host = ScriptedHost(replies=[value], steps=[True])
        result = run_async(CodexAdapter()._elicit(params, host))
        assert result == ({"action": "accept", "content": {}} if value is True else {"action": "decline"})
        assert host.inputs[0].kind == "confirmation"
        assert not host.checks
