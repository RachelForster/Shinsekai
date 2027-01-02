"""Removing an authorized folder also narrows tasks that are already running.

The effective scope is the folders authorized when the root task began that are
still authorized now; the task's own workspace is kept. Each removal advances
the authorization revision: pending cards, remembered consents and handoffs
from before it are decided again.
"""

from __future__ import annotations

import json
import os

import pytest

from sdk.agent import AgentSessionRequest, AgentTaskRequest
from test.unit.application.agent.gate_support import (
    USER,
    Folders,
    answer,
    children,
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
    (value.authorized / "a.txt").write_bytes(b"alpha\n")
    (value.private / "secret.txt").write_bytes(b"secret\n")
    return value


@pytest.fixture
def service(tmp_path, folders):
    owner = make_service(tmp_path, folders)
    owner.start()
    yield owner
    owner.close()


def _read(call_id, path, **extra):
    return {"callId": call_id, "tool": "read", "arguments": {"path": str(path)}, **extra}


def _checked(service, task_id, count):
    """Wait until the host admitted ``count`` built-in calls of the task."""
    wait_for(lambda: len(service._store.tool_calls(task_id)) >= count)


def test_removed_folder_leaves_the_running_task(service, folders):
    a = folders.authorized / "a.txt"
    client, task_id = start(service, "deep", {"native": [_read("r1", a), _read("r2", a, pauseMs=800)]})
    _checked(service, task_id, 1)
    folders.roots.clear()  # The user removes the folder while the task runs.
    request = answer(client, task_id, False, key="agent.confirm.readOutside")
    assert request["messageParams"]["path"] == os.path.realpath(a)
    steps = native_data(terminal(client, task_id))
    assert steps[0]["text"] == "alpha\n"
    assert steps[1] == {"callId": "r2", "allowed": False, "reason": steps[1]["reason"]}


def test_pending_card_is_decided_again_after_a_removal(service, folders):
    secret = folders.private / "secret.txt"
    client, task_id = start(service, "deep", {"native": [_read("r1", secret)]})
    first = wait_for(lambda: pending_request(client, task_id))
    folders.roots.clear()  # Removed while the card waits for an answer.
    answer(client, task_id, True, key="agent.confirm.readOutside")
    second = wait_for(lambda: pending_request(client, task_id))
    assert second["inputRequestId"] != first["inputRequestId"]  # The yes was void.
    answer(client, task_id, False, key="agent.confirm.readOutside")
    assert native_data(terminal(client, task_id))[0]["allowed"] is False


def test_remembered_consent_is_forgotten_after_a_removal(service, folders):
    secret = folders.private / "secret.txt"
    plan = {"native": [_read("r1", secret), _read("r2", secret, pauseMs=800)]}
    client, task_id = start(service, "deep", plan)
    answer(client, task_id, True, key="agent.confirm.readOutside")
    _checked(service, task_id, 1)
    folders.roots.clear()
    answer(client, task_id, False, key="agent.confirm.readOutside")
    steps = native_data(terminal(client, task_id))
    assert [step["allowed"] for step in steps] == [True, False]


def test_adding_a_folder_keeps_remembered_consent(service, folders, tmp_path):
    secret = folders.private / "secret.txt"
    later = tmp_path / "later"
    later.mkdir()
    plan = {"native": [_read("r1", secret), _read("r2", secret, pauseMs=800)]}
    client, task_id = start(service, "deep", plan)
    answer(client, task_id, True, key="agent.confirm.readOutside")
    _checked(service, task_id, 1)
    folders.roots.append(str(later))  # Widening is no revocation.
    steps = native_data(terminal(client, task_id))
    assert [step["allowed"] for step in steps] == [True, True]


def test_workspace_survives_the_removal(service, folders):
    client = service.bind(USER, profile_ids=("deep",))
    session = client.create_session(
        AgentSessionRequest(backend_id="mock", profile_id="deep", model_ref="model")
    )
    workspace = folders.state / session.session_id / "workspace"
    workspace.mkdir(parents=True)
    (workspace / "notes.txt").write_bytes(b"own notes\n")
    a = folders.authorized / "a.txt"
    plan = {"native": [_read("r1", a), _read("r2", workspace / "notes.txt", pauseMs=800)]}
    receipt = client.submit_task(
        AgentTaskRequest(
            request_id="workspace",
            session_id=session.session_id,
            origin=USER,
            input={"text": "Read."},
            context=[{"kind": "text", "source": "mock:plan", "text": json.dumps(plan)}],
            lifetime="detached",
        )
    )
    _checked(service, receipt.task_id, 1)
    folders.roots.clear()
    steps = native_data(terminal(client, receipt.task_id))
    assert [step["allowed"] for step in steps] == [True, True]
    assert steps[1]["text"] == "own notes\n"


def test_handoff_keeps_only_the_remaining_scope(service, folders):
    a = folders.authorized / "a.txt"
    plan = {
        "native": [_read("r1", a)],
        "summary": "x\nESCALATE: more",
        "handoff": {"native": [_read("c1", a, pauseMs=800)]},
    }
    client, parent_id = start(service, "quick", plan)
    _checked(service, parent_id, 1)
    folders.roots.clear()  # Removed while the task is being handed over.
    child = wait_for(lambda: (found := children(client, parent_id)) and found[0])
    answer(client, child.task_id, False, key="agent.confirm.readOutside")
    assert native_data(terminal(client, child.task_id))[0]["allowed"] is False


def test_pending_command_card_is_asked_again_after_a_removal(service, folders):
    command = {"callId": "s1", "tool": "bash", "arguments": {"command": "echo hi"}}
    client, task_id = start(service, "deep", {"native": [command]})
    wait_for(lambda: pending_request(client, task_id))
    folders.roots.clear()
    answer(client, task_id, True, key="agent.confirm.execute")
    answer(client, task_id, False, key="agent.confirm.execute")
    assert native_data(terminal(client, task_id))[0]["allowed"] is False


def test_scope_saved_before_workspaces_were_listed_apart(service, folders):
    workspace = os.path.realpath(folders.state / "as_old" / "workspace")
    split = service._split_workspaces([str(folders.authorized), workspace])
    assert split == {"roots": [str(folders.authorized)], "workspaces": [workspace]}
