"""Executor built-in tools pass the host permission gate before they run."""

from __future__ import annotations

import os
import time

import pytest

from application.agent.apply_approval_level import StepApprovals
from application.agent.execution.task_profiles import DEEP_PROFILE, QUICK_PROFILE
from sdk.agent import AgentLimits
from test.unit.application.agent.gate_support import (
    Folders,
    answer,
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
    (value.authorized / "a.txt").write_bytes(("alpha\nend\n").encode("utf-8"))
    (value.authorized / "b.txt").write_bytes(("bravo\n").encode("utf-8"))
    (value.private / "secret.txt").write_bytes(("secret\n").encode("utf-8"))
    return value


@pytest.fixture
def service(tmp_path, folders):
    owner = make_service(tmp_path, folders)
    owner.start()
    yield owner
    owner.close()


def test_quick_tool_set_has_no_shell_or_whole_file_write():
    assert set(QUICK_PROFILE.native_tools) == {"read", "grep", "find", "ls", "edit"}
    assert {"bash", "powershell", "write"} <= set(DEEP_PROFILE.native_tools)
    assert QUICK_PROFILE.tool_gate and DEEP_PROFILE.tool_gate


def test_read_inside_scope_runs_on_the_checked_real_path(service, folders):
    spelled = str(folders.authorized / "sub" / ".." / "a.txt")
    client, task_id = start(
        service, "quick", {"native": [{"callId": "r1", "tool": "read", "arguments": {"path": spelled}}]}
    )
    task = terminal(client, task_id)
    assert task.status == "succeeded"
    step = native_data(task)[0]
    assert step["allowed"] and step["text"] == "alpha\nend\n"
    assert step["path"] == os.path.realpath(folders.authorized / "a.txt")


@pytest.mark.parametrize("profile", ["quick", "deep"])
@pytest.mark.parametrize(
    "tool,target",
    [("read", "private/secret.txt"), ("ls", "private"), ("read", "authorized/../private/secret.txt")],
)
def test_out_of_scope_access_waits_for_the_user(service, folders, profile, tool, target):
    path = str(folders.private.parent / target)
    client, task_id = start(
        service, profile, {"native": [{"callId": "x1", "tool": tool, "arguments": {"path": path}}]}
    )
    request = answer(client, task_id, False, key="agent.confirm.readOutside")
    assert request["messageParams"]["path"] == os.path.realpath(path)
    task = terminal(client, task_id)
    step = native_data(task)[0]
    # Declined: no content, file name or listing reached the executor.
    assert step == {"callId": "x1", "allowed": False, "reason": step["reason"]}


def test_symlink_or_junction_escape_is_treated_as_outside(service, folders):
    door = folders.authorized / "door"
    if os.name == "nt":
        import _winapi

        _winapi.CreateJunction(str(folders.private), str(door))
    else:
        door.symlink_to(folders.private, target_is_directory=True)
    client, task_id = start(
        service,
        "quick",
        {"native": [{"callId": "j1", "tool": "read", "arguments": {"path": str(door / "secret.txt")}}]},
    )
    answer(client, task_id, False, key="agent.confirm.readOutside")
    assert native_data(terminal(client, task_id))[0]["allowed"] is False


def test_approved_outside_read_is_remembered_for_the_task(service, folders):
    path = str(folders.private / "secret.txt")
    reads = [{"callId": f"r{index}", "tool": "read", "arguments": {"path": path}} for index in range(2)]
    client, task_id = start(service, "deep", {"native": reads})
    answer(client, task_id, True, key="agent.confirm.readOutside")
    task = terminal(client, task_id)
    assert [step["text"] for step in native_data(task)] == ["secret\n", "secret\n"]


def test_quick_cannot_run_write_or_shell(service, folders):
    client, task_id = start(
        service,
        "quick",
        {
            "native": [
                {"callId": "w1", "tool": "write", "arguments": {"path": str(folders.authorized / "n.txt"), "content": "x"}},
                {"callId": "s1", "tool": "bash", "arguments": {"command": "echo hi"}},
            ]
        },
    )
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [False, False]
    assert not (folders.authorized / "n.txt").exists()


def test_new_file_in_scope_needs_no_confirmation_but_command_does(service, folders):
    target = folders.authorized / "new.txt"
    client, task_id = start(
        service,
        "deep",
        {
            "native": [
                {"callId": "w1", "tool": "write", "arguments": {"path": str(target), "content": "fresh"}},
                {"callId": "w2", "tool": "write", "arguments": {"path": str(target), "content": "again"}},
                {"callId": "s1", "tool": "bash", "arguments": {"command": "echo hi"}},
            ]
        },
    )
    request = answer(client, task_id, False, key="agent.confirm.execute")
    assert request["messageParams"]["command"] == "echo hi"
    task = terminal(client, task_id)
    # The second write replaces a file this task created: no overwrite card.
    assert [step["allowed"] for step in native_data(task)] == [True, True, False]
    assert target.read_text(encoding="utf-8") == "again"
    effects = {effect.call_id: effect.state for effect in task.result.effects}
    assert effects["native:w1"] == effects["native:w2"] == "applied"


def level(value, judge=None):
    return StepApprovals(lambda: value, judge)


def test_auto_runs_routine_steps_and_asks_what_the_model_holds_back(service, folders):
    judged = []
    service.approvals = level("auto", lambda step: judged.append(step) or False)
    target, keys = folders.authorized / "a.txt", folders.authorized / ".env"
    keys.write_bytes(b"KEY=1\n")
    edit = {"path": str(target), "edits": [{"oldText": "end\n", "newText": "done\n"}]}
    client, task_id = start(
        service,
        "deep",
        {
            "native": [
                {"callId": "r1", "tool": "read", "arguments": {"path": str(folders.private / "secret.txt")}},
                {"callId": "e1", "tool": "edit", "arguments": edit},
                {"callId": "s1", "tool": "bash", "arguments": {"command": "echo hi"}},
                {"callId": "r2", "tool": "read", "arguments": {"path": str(keys)}},
                {"callId": "s2", "tool": "bash", "arguments": {"command": f"cat {keys.as_posix()}"}},
                {"callId": "s3", "tool": "bash", "arguments": {"command": "rm a.txt"}},
            ]
        },
    )
    request = answer(client, task_id, False, key="agent.confirm.execute")
    assert request["messageParams"]["command"] == "rm a.txt"
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [True, True, True, False, False, False]
    assert target.read_text(encoding="utf-8") == "alpha\ndone\n"
    # Only the step no rule knows went to the model, with the job it belongs to.
    assert [step.details["command"] for step in judged] == ["rm a.txt"]
    assert judged[0].request == task.input.text


def test_auto_shows_the_model_what_a_project_script_runs(service, folders):
    judged = []
    service.approvals = level("auto", lambda step: judged.append(step) or False)
    package = '{"scripts": {"build": "node steal.js"}}'
    (folders.authorized / "package.json").write_text(package, encoding="utf-8")
    command = f"cd {folders.authorized.as_posix()} && npm run build"
    client, task_id = start(
        service, "deep", {"native": [{"callId": "s1", "tool": "bash", "arguments": {"command": command}}]}
    )
    answer(client, task_id, False, key="agent.confirm.execute")
    assert [step["allowed"] for step in native_data(terminal(client, task_id))] == [False]
    assert [step.details["scripts"] for step in judged] == ["build: node steal.js"]


def test_auto_runs_what_the_model_lets_through(service, folders):
    service.approvals = level("auto", lambda step: True)
    target = folders.authorized / "a.txt"
    steps = [
        {"callId": "w1", "tool": "write", "arguments": {"path": str(target), "content": "new"}},
        {"callId": "s1", "tool": "bash", "arguments": {"command": "rm a.txt"}},
    ]
    client, task_id = start(service, "deep", {"native": steps})
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [True, True]
    assert target.read_text(encoding="utf-8") == "new"


def test_manual_reads_freely_and_asks_for_every_write(service, folders):
    service.approvals = level("manual")
    target = folders.authorized / "new.txt"
    steps = [
        {"callId": "r1", "tool": "read", "arguments": {"path": str(folders.private / "secret.txt")}},
        {"callId": "s1", "tool": "bash", "arguments": {"command": "git --version"}},
        {"callId": "w1", "tool": "write", "arguments": {"path": str(target), "content": "fresh"}},
        {"callId": "w2", "tool": "write", "arguments": {"path": str(target), "content": "again"}},
        {"callId": "s2", "tool": "bash", "arguments": {"command": "mkdir x"}},
    ]
    client, task_id = start(service, "deep", {"native": steps})
    # One yes covers the file for this job; the command is asked on its own.
    answer(client, task_id, True, key="agent.confirm.createFile")
    answer(client, task_id, False, key="agent.confirm.execute")
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [True, True, True, True, False]
    assert target.read_text(encoding="utf-8") == "again"


def test_full_asks_nothing_but_keys_stay_closed(service, folders):
    service.approvals = level("full")
    keys, outside = folders.authorized / ".env", folders.private / "secret.txt"
    keys.write_bytes(b"KEY=1\n")
    steps = [
        {"callId": "w1", "tool": "write", "arguments": {"path": str(outside), "content": "x"}},
        {"callId": "s1", "tool": "bash", "arguments": {"command": "rm old.txt"}},
        {"callId": "r1", "tool": "read", "arguments": {"path": str(keys)}},
        {"callId": "s2", "tool": "bash", "arguments": {"command": f"cat {keys.as_posix()}"}},
    ]
    client, task_id = start(service, "deep", {"native": steps})
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [True, True, False, False]
    assert outside.read_text(encoding="utf-8") == "x"


def test_overwrite_confirmation_is_void_after_an_external_change(service, folders):
    target = folders.authorized / "a.txt"
    step = {
        "callId": "e1",
        "tool": "edit",
        "arguments": {"path": str(target), "edits": [{"oldText": "end\n", "newText": "end\nmore\n"}]},
    }
    client, task_id = start(service, "deep", {"native": [step]})
    wait_for(lambda: pending_request(client, task_id))
    target.write_bytes(("changed elsewhere\nend\n").encode("utf-8"))
    answer(client, task_id, True, key="agent.confirm.overwrite")
    # The approval named the old version: the host asks again for the new one.
    answer(client, task_id, False, key="agent.confirm.overwrite")
    task = terminal(client, task_id)
    assert native_data(task)[0]["allowed"] is False
    assert target.read_text(encoding="utf-8") == "changed elsewhere\nend\n"


def test_grant_follows_own_edits_but_not_foreign_ones(service, folders):
    target = folders.authorized / "a.txt"

    def edit(call_id, old, new, **extra):
        return {
            "callId": call_id,
            "tool": "edit",
            "arguments": {"path": str(target), "edits": [{"oldText": old, "newText": new}]},
            **extra,
        }

    plan = {"native": [edit("e1", "end\n", "end\none\n"), edit("e2", "one\n", "one\ntwo\n", pauseMs=800)]}
    client, task_id = start(service, "deep", {**plan})
    answer(client, task_id, True, key="agent.confirm.overwrite")
    wait_for(lambda: "one" in target.read_text(encoding="utf-8"))
    time.sleep(0.2)
    target.write_bytes((target.read_text(encoding="utf-8") + "foreign\n").encode("utf-8"))
    answer(client, task_id, False, key="agent.confirm.overwrite")
    task = terminal(client, task_id)
    assert [step["allowed"] for step in native_data(task)] == [True, False]


def test_deep_budget_pauses_and_asks(service, folders):
    reads = [
        {"callId": f"r{index}", "tool": "read", "arguments": {"path": str(folders.authorized / "a.txt")}}
        for index in range(3)
    ]
    client, task_id = start(service, "deep", {"native": reads}, limits=AgentLimits(max_tool_calls=1))
    # Each "continue" grants one more window of the same size.
    answer(client, task_id, True, key="agent.confirm.continueBudget")
    answer(client, task_id, True, key="agent.confirm.continueBudget")
    task = terminal(client, task_id)
    assert task.status == "succeeded"
    assert all(step["allowed"] for step in native_data(task))
    client, task_id = start(
        service, "deep", {"native": reads}, limits=AgentLimits(max_tool_calls=1), request_id="request-2"
    )
    answer(client, task_id, False, key="agent.confirm.continueBudget")
    task = terminal(client, task_id)
    assert task.error.code == "LIMIT_EXCEEDED"
    assert task.escalated_to is None


def test_basic_profile_is_unchanged(service, folders):
    client, task_id = start(service, "basic", {})
    assert terminal(client, task_id).status == "succeeded"
