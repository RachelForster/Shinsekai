"""Cursor through its ACP server and its hook, against a scripted fake program."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

import pytest

import ai.agent.backends.external.cursor_hook as cursor_hook
from ai.agent.backends.external.cursor import CursorAdapter
from ai.agent.backends.external.rpc import RpcError
from ai.agent.backends.external.cursor_gate import cursor_environment, hook_command, project_folder
from sdk.agent import AgentRequestError

from acp_doubles import SHELL, AnsweringHost, PickyHost, ask, entries, replies, scripted, sent, update
from external_agent_doubles import RecordingHost, collect, make_session, make_task

HOOK = str(Path(cursor_hook.__file__))


def cursor(tmp_path, **scenario):
    return scripted(tmp_path, CursorAdapter, hook_script=HOOK, **scenario)


def hook(tool: str, call_id: str = "", **raw) -> dict:
    return {"hook": {"tool_name": tool, "tool_input": raw, "tool_use_id": call_id}}


def verdicts(log) -> list[str]:
    return [entry["verdict"]["permission"] for entry in entries(log) if "hook" in entry]


def say(text: str) -> dict:
    return update("agent_message_chunk", content={"type": "text", "text": text})


def chosen(log) -> list[str]:
    return [reply["result"]["outcome"].get("optionId") for reply in replies(log)]


def test_untrusted_workspace_has_a_distinct_error_and_is_never_auto_trusted(tmp_path, run_async):
    class Channel:
        async def request(self, *args, **kwargs):
            raise RpcError(-32600, "Invalid request: Workspace Trust Required: untrusted folder")

    adapter = CursorAdapter()
    session = make_session(tmp_path, "cursor")
    with pytest.raises(AgentRequestError) as error:
        run_async(adapter._open(Channel(), session))
    assert error.value.error.code == "TOOL_DENIED"
    assert error.value.error.details["reason"] == "workspace_trust"
    assert not {"--force", "--trust", "--yolo"} & set(adapter.command_for(session))


def test_every_step_waits_for_the_gate_in_the_hook(tmp_path, run_async):
    session = make_session(tmp_path, "cursor")
    notes, doomed = session.workspace / "notes.txt", session.workspace / "old.txt"
    notes.write_text("alpha\n", encoding="utf-8")
    doomed.write_text("x", encoding="utf-8")
    adapter, log = cursor(tmp_path, turn=[
        hook("Read", "r1", file_path=str(notes)),
        hook("Read", "w0", file_path=str(session.workspace / "new.txt")),  # Not there yet.
        hook("Write", "w1", file_path=str(notes), content="贝塔\n"),
        hook("Write", "w2", file_path=str(session.workspace / "blocked.txt"), content="x"),
        hook("Grep", "g1", pattern="alpha", file_path=str(session.workspace), glob="*.txt"),
        hook("Grep", "g2", pattern="", file_path=str(session.workspace), glob="**/*.txt"),
        hook("Delete", "d1", file_path=str(doomed)),
        hook("Write", "odd", file_path=str(notes)),
        say("Done."),
    ])
    host = PickyHost()
    out = run_async(collect(adapter, session, make_task(), host))

    assert verdicts(log) == ["allow", "allow", "allow", "deny", "allow", "allow", "allow", "deny"]
    remove = f"Remove-Item -LiteralPath '{doomed}'" if SHELL == "powershell" else f"rm -- '{doomed}'"
    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("read", {"path": str(notes)}),
        ("write", {"path": str(notes), "content": "贝塔\n"}),
        ("write", {"path": str(session.workspace / "blocked.txt"), "content": "x"}),
        ("grep", {"pattern": "alpha", "path": str(session.workspace), "glob": "*.txt"}),
        ("find", {"pattern": "**/*.txt", "path": str(session.workspace)}),
        (SHELL, {"command": remove}),
    ]
    assert out[-1].payload.status == "succeeded"


def test_a_step_the_hook_let_through_is_not_asked_again(tmp_path, run_async):
    session = make_session(tmp_path, "cursor")
    command = {"command": "git status"}
    adapter, log = cursor(tmp_path, turn=[
        update("tool_call", toolCallId="s1", title="`git status`", kind="execute", status="pending", rawInput=command),
        hook("Shell", "another-id", **command),
        ask({"toolCallId": "s1", "kind": "execute", "title": "`git status`"}),
        update("tool_call_update", toolCallId="s1", status="completed", rawOutput={"exitCode": 0}),
        hook("Delete", "d1", file_path="old.txt"),
        ask({"toolCallId": "d1", "kind": "edit", "title": "Delete `old.txt`"}),
        hook("WebSearch", "x", search_term="acp"),
        ask({"toolCallId": "web_1", "kind": "search", "title": "Web search: acp"}),
        ask({"toolCallId": "web_2", "kind": "search", "title": "Web search: other"}),
        hook("MCP:create_issue", "m1", title="Bug"),
        ask({"toolCallId": "m1", "kind": "other", "title": "tracker: create_issue"}),
    ])
    host = RecordingHost()
    run_async(collect(adapter, session, make_task(), host))

    assert chosen(log) == ["yes"] * 5
    assert [check.arguments.get("tool") or check.tool_name for check in host.checks] == [
        SHELL, SHELL, "WebSearch", "search", "create_issue",
    ]
    assert [(item.tool_name, item.is_error) for item in host.settlements] == [(SHELL, False), (SHELL, True)]


def test_a_refused_step_is_shown_as_failed(tmp_path, run_async):
    session = make_session(tmp_path, "cursor")
    target = str(session.workspace / "blocked.txt")
    adapter, log = cursor(tmp_path, turn=[
        update("tool_call", toolCallId="w1", title="Edit File", kind="edit", status="pending", rawInput={}),
        update("tool_call_update", toolCallId="w1", rawInput={"path": target}, locations=[{"path": target}]),
        hook("Write", "w1", file_path=target, content="x"),
        update("tool_call_update", toolCallId="w1", status="completed"),
    ])
    out = run_async(collect(adapter, session, make_task(), PickyHost()))
    shown = [event.payload for event in out if event.type.value == "activity.updated" and event.payload.kind == "tool"]
    assert [(item.target, item.status) for item in shown] == [(target, "running"), (target, "failed")]


def test_cursors_own_notes_need_no_approval_but_its_hook_file_does(tmp_path, run_async, monkeypatch):
    data = Path(tempfile.mkdtemp(prefix="cursor-"))
    monkeypatch.setattr("ai.agent.backends.external.cursor_gate.tempfile.mkdtemp", lambda prefix: str(data))
    session = make_session(tmp_path, "cursor")
    project = data / "projects" / project_folder(str(session.workspace))
    written = {}

    class Host(RecordingHost):
        async def check_native_tool(self, request):
            written.update(json.loads((project / ".cursor" / "hooks.json").read_text(encoding="utf-8")))
            return await super().check_native_tool(request)

    adapter, log = cursor(tmp_path, turn=[
        hook("Write", "1", file_path=str(project / "agent-tools" / "long.txt"), content="x"),
        hook("Write", "2", file_path=str(project / "agent-tools" / ".." / ".cursor" / "hooks.json"), content="{}"),
    ])
    host = Host({"write": False})
    run_async(collect(adapter, session, make_task(), host))
    assert verdicts(log) == ["allow", "deny"] and len(host.checks) == 1
    step, = written["hooks"]["preToolUse"]
    assert step["failClosed"] is True and step["command"] == hook_command()
    assert not data.exists()  # Gone with the task.


@pytest.mark.parametrize("unseen", [
    {"kind": "edit", "content": [{"type": "diff", "path": "a.txt", "oldText": "a", "newText": "b"}]},
    {"kind": "execute", "rawInput": {"command": "git push"}, "rawOutput": {"exitCode": 0}},
])
def test_a_change_the_hook_never_saw_ends_the_task(tmp_path, run_async, unseen):
    adapter, _ = cursor(tmp_path, turn=[
        update("tool_call", toolCallId="t1", title="x", status="pending", **unseen),
        update("tool_call_update", toolCallId="t1", status="completed"),
    ])
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, make_session(tmp_path, "cursor"), make_task(), RecordingHost()))
    assert caught.value.error.code == "BACKEND_UNAVAILABLE"


def test_plan_refusal_never_changes_model_or_resends_the_prompt(tmp_path, run_async):
    session = make_session(tmp_path, "cursor")
    upgrade = say("\n\nUpgrade your plan to continue")
    adapter, log = cursor(tmp_path, new_session="c-1", turns=[[upgrade], [say("Done.")]])
    out = run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert out[-1].payload.status == "failed" and out[-1].payload.error.code == "LIMIT_EXCEEDED"
    assert not sent(log, "session/set_config_option") and len(sent(log, "session/prompt")) == 1

    told_again = [say("Old answer")["update"]]
    adapter, log = cursor(tmp_path, resumable=["c-1"], replay=told_again, turns=[[upgrade], [upgrade]])
    out = run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert sent(log, "session/load")[0]["sessionId"] == "c-1" and not sent(log, "session/set_config_option")
    assert not any("Old answer" in str(event.payload) for event in out)
    assert out[-1].payload.status == "failed" and out[-1].payload.error.code == "LIMIT_EXCEEDED"


def test_to_dos_and_questions_reach_the_user(tmp_path, run_async):
    options = [{"id": "r", "label": "Red"}, {"id": "b", "label": "Blue"}]
    questions = {"questions": [
        {"id": "q1", "prompt": "Which colour?", "options": options},
        {"id": "q2", "prompt": "Which ones?", "options": options, "allowMultiple": True},
    ]}
    adapter, log = cursor(tmp_path, turn=[
        {"request": "cursor/update_todos", "params": {"todos": [
            {"id": "1", "content": "Read", "status": "in_progress"},
            {"id": "2", "content": "Write", "status": "pending"},
        ]}},
        {"request": "cursor/update_todos", "params": {"merge": True, "todos": [
            {"id": "1", "content": "Read", "status": "completed"},
        ]}},
        {"request": "cursor/ask_question", "params": questions},
        {"request": "cursor/ask_question", "params": questions},
    ])
    host = AnsweringHost(["o2", "1, 2"])
    run_async(collect(adapter, make_session(tmp_path, "cursor"), make_task(), host))
    assert host.tool_calls[-1].arguments == {
        "steps": [{"title": "Read", "status": "completed"}, {"title": "Write", "status": "pending"}]
    }
    answered, skipped = (reply["result"]["outcome"] for reply in replies(log)[2:])
    assert answered == {"outcome": "answered", "answers": [
        {"questionId": "q1", "selectedOptionIds": ["b"]}, {"questionId": "q2", "selectedOptionIds": ["r", "b"]},
    ]}
    assert skipped["outcome"] == "skipped"


def test_cursor_signs_in_with_the_login_it_has(tmp_path, run_async):
    methods = {"initialize": {"authMethods": [{"id": "cursor_login"}]}}
    session = make_session(tmp_path, "cursor")
    adapter, log = cursor(tmp_path, **methods)
    run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert sent(log, "authenticate") == [{"methodId": "cursor_login"}]

    adapter, _ = cursor(tmp_path, auth_error={"code": -32603, "message": "nope"}, **methods)
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert caught.value.error.code == "AUTH_REQUIRED"


def test_without_the_gate_the_hook_says_no(monkeypatch, capsys):
    class Input:
        buffer = __import__("io").BytesIO(b'\xef\xbb\xbf{"tool_name": "Write"}')

    monkeypatch.setattr("sys.stdin", Input)
    monkeypatch.setenv(cursor_hook.VARIABLE, "1:wrong")
    cursor_hook.main()
    assert json.loads(capsys.readouterr().out)["permission"] == "deny"


def test_cursor_gets_the_shell_its_hook_line_is_written_for(monkeypatch):
    assert project_folder("C:\\Users\\me\\a_b/ws") == "C-Users-me-a-b-ws"
    assert hook_command(windows=True).startswith("& '") and hook_command(windows=False).startswith("'")
    monkeypatch.setattr("ai.agent.backends.external.cursor_gate.os.name", "nt")
    assert cursor_environment({"SHELL": "/usr/bin/bash", "MSYSTEM": "MINGW64", "PATH": "x"}) == {"PATH": "x"}
