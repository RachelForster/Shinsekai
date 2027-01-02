"""DSH through its ACP profile, against a scripted fake program."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
import yaml

from ai.agent.backends.external.dsh import OVERLAY, DshAdapter, account_model
from core.paths import resource_path

from acp_doubles import PickyHost, ask, replies, scripted, sent, update
from external_agent_doubles import RecordingHost, collect, make_session, make_task


def call(call_id: str, tool: str, **raw) -> dict:
    return update("tool_call", toolCallId=call_id, title=tool, kind="other", status="in_progress", rawInput=raw)


def steps(*calls) -> list[dict]:
    """Each call as DSH reports it, followed by its question, which names only the call."""
    turn = []
    for item in calls:
        turn += [item, ask({"toolCallId": item["update"]["toolCallId"]})]
    return turn


def chosen(log) -> list[str]:
    return [reply["result"]["outcome"].get("optionId") for reply in replies(log)]


def test_every_tool_is_checked_under_the_gates_own_name(tmp_path, run_async):
    session = make_session(tmp_path, "dsh")
    (session.workspace / "src").mkdir()
    adapter, log = scripted(tmp_path, DshAdapter, turn=steps(
        call("1", "read", file_path="notes.txt"),
        call("2", "read", file_path="src"),
        call("3", "write", file_path="new.txt", content="hi"),
        call("4", "edit", file_path="notes.txt", old_string="beta", new_string="BETA"),
        call("5", "glob", pattern="*.py", path="src"),
        call("6", "grep", pattern="TODO", include="*.md"),
        call("7", "pwsh", command="git status", description="Check"),
        call("8", "bash", command="ls", workdir=str(tmp_path)),
        call("9", "write", file_path="blocked.txt", content="x"),
    ))
    host = PickyHost()
    out = run_async(collect(adapter, session, make_task(), host))

    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("read", {"path": "notes.txt"}),
        ("ls", {"path": "src"}),
        ("write", {"path": "new.txt", "content": "hi"}),
        ("edit", {"path": "notes.txt", "edits": [{"oldText": "beta", "newText": "BETA"}]}),
        ("find", {"pattern": "*.py", "path": "src"}),
        ("grep", {"pattern": "TODO", "glob": "*.md"}),
        ("powershell", {"command": "git status"}),
        ("bash", {"command": f"cd '{tmp_path}' && ls"}),
        ("write", {"path": "blocked.txt", "content": "x"}),
    ]
    assert chosen(log) == ["yes"] * 8 + ["no"]
    assert out[-1].payload.status == "succeeded"


def test_other_tools_go_by_the_permission_level_and_unknown_effects_are_refused(tmp_path, run_async):
    session = make_session(tmp_path, "dsh")
    todos = [{"content": "Look", "status": "in_progress"}]
    adapter, log = scripted(tmp_path, DshAdapter, turn=[
        *steps(
            call("1", "web_search", queries=["acp", "dsh"]),
            call("2", "docs__find", name="x"),
            call("3", "todo_write", todos=todos),
            call("4", "apply_patch", input="*** Begin Patch"),
            call("5", "pwsh", description="no command"),
        ),
        ask({"toolCallId": "never-announced"}),
    ])
    host = RecordingHost()
    out = run_async(collect(adapter, session, make_task(), host))

    assert [(check.tool_name, check.arguments) for check in host.checks] == [
        ("external_step", {"agent": "DSH", "tool": "web_search", "target": "acp, dsh"}),
        ("external_step", {"agent": "DSH", "tool": "docs__find", "target": "x"}),
    ]
    assert chosen(log) == ["yes", "yes", "yes", "no", "no", "no"]
    assert host.tool_calls[0].arguments == {"steps": [{"title": "Look", "status": "in_progress"}]}
    shown = {event.payload.name for event in out if event.type.value == "activity.updated"}
    assert "web_search" in shown and "todo_write" not in shown


def test_the_policy_comes_before_the_task_and_a_follow_up_resumes(tmp_path, run_async):
    session = make_session(tmp_path, "dsh")
    first, log = scripted(tmp_path, DshAdapter, new_session="s-1")
    run_async(collect(first, session, make_task("one"), RecordingHost()))
    text = sent(log, "session/prompt")[0]["prompt"][0]["text"]
    assert text.startswith("<shinsekai-policy>\nTest policy.\n</shinsekai-policy>")
    assert text.endswith("<shinsekai-task>\none\n</shinsekai-task>")

    second, log = scripted(tmp_path, DshAdapter, resumable=["s-1"])
    run_async(collect(second, session, make_task("two"), RecordingHost()))
    assert sent(log, "session/resume")[0]["sessionId"] == "s-1" and sent(log, "session/new") == []


def model_options(current: str) -> dict:
    account = [{"value": json.dumps(["deepseek-account", "deepseek-flash"]), "name": "Flash"}]
    key = [{"value": json.dumps(["deepseek-official", "deepseek-v4-flash"]), "name": "flash"}]
    return {"configOptions": [
        {"id": "reasoning_effort", "currentValue": "high", "options": []},
        {"id": "model", "currentValue": json.dumps([current, "x"]), "options": [
            {"group": "deepseek-official", "options": key}, {"group": "deepseek-account", "options": account},
        ]},
    ]}


def test_the_signed_in_account_is_used_when_there_is_no_key(tmp_path, run_async, monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    session = make_session(tmp_path, "dsh")
    adapter, log = scripted(tmp_path, DshAdapter, session=model_options("deepseek-official"))
    run_async(collect(adapter, session, make_task(), RecordingHost()))
    assert sent(log, "session/set_config_option") == [
        {"sessionId": "sess-new", "configId": "model", "value": '["deepseek-account", "deepseek-flash"]'}
    ]
    assert account_model(model_options("deepseek-account")) is None
    assert account_model({}) is None
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test")
    assert account_model(model_options("deepseek-official")) is None


def test_the_overlay_makes_dsh_ask_whatever_the_user_saved(tmp_path):
    session = make_session(tmp_path, "dsh")
    command = DshAdapter().command_for(session)
    assert command[-4:-1] == ["--profile", "acp", "--patch"] and Path(command[-1]).is_file()

    overlay = Path(resource_path(OVERLAY))

    class Loader(yaml.SafeLoader):
        pass

    Loader.add_constructor("tag:yaml.org,2002:js", lambda loader, node: node.value)
    rows = yaml.load(overlay.read_text(encoding="utf-8"), Loader)
    by_id = {row["id"]: row for row in rows if "id" in row}
    assert by_id["approval"]["config"]["policy"] == "ask"
    presets = by_id["permission"]["config"]
    assert presets["presets"][presets["defaultPreset"]]["approval"] == "ask"
    assert by_id["tool-fs"]["config"] == {"applyPatch": False}
    assert all(by_id[name]["disabled"] for name in ("tool-subagent", "tool-subagent-fork", "tool-workflow"))
    inserted = next(row["insert"] for row in rows if "insert" in row)
    assert (overlay.parent / inserted[0]["name"]).is_file()


@pytest.mark.parametrize("scenario", [{"new_error": {"code": -32000, "message": "Authentication required"}}])
def test_sign_in_problems_name_the_program(tmp_path, run_async, scenario):
    from sdk.agent import AgentRequestError

    adapter, _ = scripted(tmp_path, DshAdapter, **scenario)
    with pytest.raises(AgentRequestError) as caught:
        run_async(collect(adapter, make_session(tmp_path, "dsh"), make_task(), RecordingHost()))
    assert caught.value.error.code == "AUTH_REQUIRED" and "DSH" in caught.value.error.message
