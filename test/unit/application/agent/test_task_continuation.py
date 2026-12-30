"""Continuation uses a new task and consent scope with the same native conversation."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from sdk.agent import AgentDelegationRequest, AgentInputAnswer, AgentRequestError
from test.unit.application.agent.test_runtime import ModelConfig, wait_for
from test.unit.application.agent.test_executor_registry import (
    programs, start, _delegate, _task,  # noqa: F401
)


def _config(*paths):
    config = ModelConfig()
    config.key = ""
    config.config = SimpleNamespace(
        api_config=config.config.api_config,
        system_config=SimpleNamespace(agent_authorized_dirs=[str(p) for p in paths]),
    )
    return config


def _project(tmp_path):
    project = tmp_path / "authorized project"
    project.mkdir()
    return project


def check_pi_history(runtime, config, tmp_path, requests):
    """Called from the official Pi HTTP fixture with a local, non-billable model."""
    project = _project(tmp_path)
    config.config = SimpleNamespace(
        api_config=config.config.api_config,
        system_config=SimpleNamespace(agent_authorized_dirs=[str(project)]),
    )
    previous = None
    for text in ("initial-marker", "follow-up"):
        receipt = runtime.delegate_task("chat", "branch", AgentDelegationRequest(
            task=text, executor="builtin", continue_from=previous,
            project_dir=None if previous else str(project),
        ))
        done = _task(runtime, receipt)
        assert done.status == "succeeded", done.error
        previous = done.task_id
    assert len(requests) == 2 and "initial-marker" in str(requests[1]["messages"])
    assert "真实 Pi HTTP" in str(requests[1]["messages"])
    assert not list(project.iterdir())
    native = Path(runtime._setup.backend.state_ref) / done.session_id / "native"
    history, = native.glob("*.jsonl")
    with history.open(encoding="utf-8") as stream:
        header = json.loads(stream.readline())
    assert header["type"] == "session" and header["id"] == done.session_id
    assert Path(header["cwd"]).samefile(project)
    # Keep the right filename but substitute an unrelated session in this fixture.
    history.write_text('{"type":"session","id":"wrong"}\n{}\n', encoding="utf-8")
    invalid = runtime.delegate_task("chat", "branch", AgentDelegationRequest(
        task="must not restart", continue_from=previous,
    ))
    stopped = _task(runtime, invalid)
    assert stopped.status == "failed" and stopped.error.code == "SESSION_RESUME_UNAVAILABLE"
    assert len(requests) == 2


def test_continuation_retains_native_session_after_restart_and_gets_fresh_consent(start, tmp_path):
    project = _project(tmp_path)
    config = _config(project)
    first, calls = start(config)
    task = _task(first, _delegate(first, "codex", project_dir=str(project), source_turn_id="a"))
    assert task.status == "succeeded", task.error
    with first.role_service() as service:
        assert service._workspace(task.session_id) == str(project.resolve())
        with service._cv, service.store.transaction():
            service._save_grant(task, "file", "modify", None, 0)
    first.close()
    owner, _ = start(config)
    kwargs = dict(continue_from=task.task_id, request_id="retry", source_turn_id="b")
    receipt = _delegate(owner, None, **kwargs)
    assert _delegate(owner, None, **kwargs).task_id == receipt.task_id
    next_task = _task(owner, receipt)
    assert next_task.status == "succeeded", next_task.error
    assert next_task.session_id == task.session_id and next_task.task_id != task.task_id
    assert next_task.continue_from == task.task_id and next_task.root_task_id is None
    assert next_task.origin.source_turn_id == "b"
    assert owner._service._granted(next_task, "file", "modify", 0) is None
    assert not calls
    with pytest.raises(AgentRequestError, match="most recent"):
        _delegate(owner, None, continue_from=task.task_id)
    third = _task(owner, _delegate(owner, None, continue_from=next_task.task_id))
    assert third.status == "succeeded" and third.session_id == task.session_id
    independent = _task(owner, _delegate(owner, "codex"))
    assert independent.session_id != task.session_id
    assert not list(project.iterdir())


def test_never_crosses_chat_branch_executor_or_project(start, tmp_path):
    project = _project(tmp_path)
    other = tmp_path / "other"
    other.mkdir()
    owner, _ = start(_config(project, other))
    task = _task(owner, _delegate(owner, "codex", project_dir=str(project)))
    for name, branch, extra in (
        ("stranger", "branch", {}),
        ("conversation", "other", {}),
        ("conversation", "branch", {"executor": "claude"}),
        ("conversation", "branch", {"project_dir": str(other)}),
        ("conversation", "branch", {"requires": "app_tools"}),
    ):
        with pytest.raises(AgentRequestError):
            owner.delegate_task(name, branch, AgentDelegationRequest(
                task="again", continue_from=task.task_id, **extra
            ))
    owner._service.invalidate_origin("conversation", "branch")
    with pytest.raises(AgentRequestError):
        _delegate(owner, "codex", continue_from=task.task_id)
    with owner.access() as client:
        assert len(client.list_tasks().tasks) == 1


def test_project_must_match_live_authorization_and_identity(start, tmp_path):
    project = _project(tmp_path)
    nested = project / "nested"
    nested.mkdir()
    config = _config(project)
    owner, _ = start(config)
    for path in (str(tmp_path), str(nested), str(nested / ".."), "relative"):
        with pytest.raises(AgentRequestError) as error:
            _delegate(owner, "codex", project_dir=path)
        assert error.value.error.code == "AUTH_REQUIRED"
    task = _task(owner, _delegate(owner, "codex", project_dir=str(project)))
    with owner.role_service() as service, service._cv, service.store.transaction():
        scope = service._scope(task, [str(project)])
        assert str(project) in scope.roots
        assert str(project) not in service._scope(task, []).roots
    config.config.system_config.agent_authorized_dirs.clear()
    with pytest.raises(AgentRequestError) as revoked:
        _delegate(owner, None, continue_from=task.task_id)
    assert revoked.value.error.code == "AUTH_REQUIRED"
    config.config.system_config.agent_authorized_dirs.append(str(project))
    project.rename(tmp_path / "old")
    project.mkdir()
    with pytest.raises(AgentRequestError) as replaced:
        _delegate(owner, None, continue_from=task.task_id)
    assert replaced.value.error.code == "SESSION_BACKEND_MISMATCH"


def test_recovered_continuation_stays_paused_until_project_is_authorized_again(start, tmp_path):
    project = _project(tmp_path)
    config = _config(project)
    owner, _ = start(config)
    initial = _task(owner, _delegate(owner, "codex", project_dir=str(project)))
    with owner._service._cv:
        followup = _delegate(owner, None, continue_from=initial.task_id)
        owner._service.queue_paused = True
    owner.close()
    config.config.system_config.agent_authorized_dirs.clear()
    recovered, _ = start(config)
    with pytest.raises(AgentRequestError) as error:
        recovered.resume_queue()
    assert error.value.error.code == "AUTH_REQUIRED" and recovered.snapshot()["queuePaused"]
    with recovered.access() as client:
        assert client.get_task(followup.task_id).status == "queued"
    config.config.system_config.agent_authorized_dirs.append(str(project))
    recovered.resume_queue()
    done = _task(recovered, followup)
    assert done.status == "succeeded" and done.session_id == initial.session_id


def test_revoked_after_submission_stops_before_launch(start, tmp_path):
    project = _project(tmp_path)
    config = _config(project)
    owner, _ = start(config)
    with owner._service._cv:
        pending = _delegate(owner, "codex", project_dir=str(project))
        config.config.system_config.agent_authorized_dirs.clear()
    failed = _task(owner, pending)
    assert failed.status == "failed" and failed.error.code == "AUTH_REQUIRED"
    assert not (Path(owner._setup.backend.state_ref) / failed.session_id).exists()
    assert owner._service._supervisor.process is None


def test_missing_native_marker_never_creates_an_empty_conversation(start):
    owner, _ = start(_config())
    task = _task(owner, _delegate(owner, "codex"))
    marker = Path(owner._setup.backend.state_ref) / task.session_id / "binding.json"
    marker.unlink()
    failed = _task(owner, _delegate(owner, None, continue_from=task.task_id))
    assert failed.status == "failed" and failed.error.code == "SESSION_RESUME_UNAVAILABLE"
    assert not marker.exists()
    with pytest.raises(AgentRequestError) as errored:
        _delegate(owner, None, continue_from=failed.task_id)
    assert errored.value.error.code == "SESSION_RESUME_UNAVAILABLE"


def test_running_job_cannot_receive_a_concurrent_followup(start):
    owner, _ = start(_config())
    receipt = owner.delegate_task("conversation", "branch", AgentDelegationRequest(
        task="wait", executor="codex"
    ))
    with owner.access() as client:
        wait_for(lambda: client.get_task(receipt.task_id).status == "waiting_input")
        with pytest.raises(AgentRequestError) as busy:
            _delegate(owner, None, continue_from=receipt.task_id)
        assert busy.value.error.code == "SESSION_BUSY"
        client.respond_input(receipt.task_id, AgentInputAnswer(input_request_id="local-question", value="yes"))
    assert _task(owner, receipt).status == "succeeded"
