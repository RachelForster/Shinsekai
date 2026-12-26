"""The real host/worker handshake with isolated, non-billable adapter doubles."""

from __future__ import annotations

import sys
import threading
from types import SimpleNamespace

import pytest

from application.agent.runtime import AgentRuntime, UI_ORIGIN
from core.agent.external_agents import PROVIDER_DEFAULT, installation_ref
from sdk.agent import AgentDelegationRequest, AgentRequestError, AgentSession
from test.unit.application.agent.test_management import applied, host_tool
from test.unit.application.agent.test_runtime import ModelConfig, wait_for

# Dispatch through the real supervisor and router. No external command can run.
_FAKE_WORKER = """
import os
from ai.agent.backends.external import router
from application.agent.worker import Worker
from core.agent.ipc import fault

class FakeAdapter:
    async def run(self, session, task, host, events, gate):
        assert not any(k.startswith("SHINSEKAI_PI_API_KEY") for k in os.environ)
        assert [tool.name for tool in task.tools] == ["shinsekai.plan"]
        assert task.tool_gate
        if task.request.input.text == "login":
            raise fault("AUTH_REQUIRED", "Sign in to the coding agent")
        if task.request.input.text == "native":
            from sdk.agent import AgentNativeToolCheck, EXTERNAL_STEP_TOOL
            verdict = await host.check_native_tool(AgentNativeToolCheck(
                call_id="same-call", tool_name=EXTERNAL_STEP_TOOL,
                arguments={"agent": session.kind, "tool": "fixture", "target": "local"},
            ))
            assert verdict.allow == (session.kind == "claude")
        if task.request.input.text in ("wait", "confirm"):
            from sdk.agent import AgentInputRequest
            kind = "confirmation" if task.request.input.text == "confirm" else "question"
            answer = await host.request_input(AgentInputRequest(
                input_request_id="local-question", kind=kind, question="Continue?"
            ))
            assert answer.value == (True if kind == "confirmation" else "yes")
        if task.request.continue_from:
            assert session.has_run and session.state["previous"] == task.request.continue_from
        if session.config.project_dir:
            assert str(session.workspace) == session.config.project_dir
            assert session.root != session.workspace
        session.state.update(previous=task.task_id, threadId="thread-1", sessionId="session-1",
                             claudeSessionId="a77798ef-d873-451c-a03d-a32ef85c884d")
        session.marker["hasRun"] = True
        session.save()
        events.summary = session.kind
        yield events.event("task.completed", events.completion())

    async def close(self):
        pass

router._adapter = lambda kind: FakeAdapter()
raise SystemExit(Worker().run())
"""


@pytest.fixture
def programs(tmp_path, monkeypatch):
    paths = {kind: tmp_path / (kind + ".exe") for kind in ("claude", "codex", "cursor", "dsh")}
    for path in paths.values():
        path.touch()
    monkeypatch.setattr("application.agent.executor_registry.find_external_agent", paths.get)
    return paths


@pytest.fixture
def start(tmp_path, monkeypatch, programs):
    owners = []
    attempts = []

    def offline(self, **kwargs):
        attempts.append("pi")
        raise OSError("offline")

    monkeypatch.setattr("application.agent.pi_configuration.PiRuntimeManager.ensure", offline)
    monkeypatch.setenv("SHINSEKAI_PI_API_KEY_INHERITED", "test-only")

    def setup(config):
        runtime = AgentRuntime(config, tmp_path, tools=(host_tool(applied),))
        owners.append(runtime)
        runtime.start()
        wait_for(lambda: runtime.snapshot()["status"] == "ready")
        runtime._service._supervisor.command = (sys.executable, "-B", "-c", _FAKE_WORKER)
        return runtime, attempts

    yield setup
    for owner in owners:
        owner.close()


def _delegate(owner, kind, **kwargs):
    return owner.delegate_task("conversation", "branch", AgentDelegationRequest(
        task="inspect", executor=kind, **kwargs
    ))


def _task(owner, receipt):
    def finished():
        with owner.access() as client:
            task = client.get_task(receipt.task_id)
            return task if task.status.is_terminal else None
    return wait_for(finished, timeout=20)


def test_missing_model_does_not_block_external_worker_or_leak_pi_keys(start, programs):
    config = ModelConfig()
    config.key = ""
    owner, attempts = start(config)
    view = owner.snapshot()
    assert view["modelRef"] is None and not view["configurationChanged"]
    rows = {row["id"]: row for row in view["executors"]}
    assert set(rows) == {"builtin", "codex", "claude", "antigravity", "cursor", "dsh"}
    assert rows["builtin"]["error"]["code"] == "AUTH_REQUIRED"
    assert rows["codex"]["authentication"] == "unknown"
    assert rows["cursor"]["installation"] == "installed" and rows["cursor"]["adapter"]
    assert rows["dsh"]["adapter"]
    assert rows["claude"]["capabilities"]["costReporting"]
    assert not rows["codex"]["capabilities"]["costReporting"]
    with pytest.raises(AgentRequestError) as refused:
        owner.create_session()
    assert refused.value.error.code == "AUTH_REQUIRED"
    for kind in ("codex", "claude", "cursor", "dsh", "codex"):
        task = _task(owner, _delegate(owner, kind))
        assert task.status == "succeeded", task.error
        assert task.result.summary == kind
        record = owner._service._session_record(task.session_id)
        assert record["executorId"] == kind and record["modelRef"] == PROVIDER_DEFAULT
        assert record["executorRef"] == installation_ref(kind, programs[kind])
        assert record["profile"]["toolNames"] == ["shinsekai.plan"]
        assert not record["skillRefs"]
        assert owner._service._descriptor.executor_id == kind
    assert attempts == []


def test_pi_download_failure_and_model_change_do_not_stop_other_tasks(start, programs):
    config = ModelConfig()
    owner, attempts = start(config)
    assert not attempts
    failed = _task(owner, _delegate(owner, "builtin"))
    assert failed.status == "failed" and failed.error.code == "BACKEND_UNAVAILABLE"
    config.key = ""
    assert owner.snapshot()["configurationChanged"]
    assert _task(owner, _delegate(owner, "claude")).status == "succeeded"
    programs["claude"].unlink()
    assert _task(owner, _delegate(owner, "codex")).status == "succeeded"
    assert attempts == ["pi"]
    with pytest.raises(AgentRequestError) as raised:
        _delegate(owner, "builtin")
    assert raised.value.error.code == "SESSION_BUSY"


def test_reject_before_queue_and_keep_disabled_or_missing_adapters_out_of_chat(start):
    config = ModelConfig()
    config.config = SimpleNamespace(api_config=config.config.api_config,
                                    system_config=SimpleNamespace(agent_disabled_executors=["claude"]))
    owner, attempts = start(config)
    grant = owner.delegations.verify(owner.delegations.issue_credential("conversation", "branch"))
    assert set(owner.delegations.executor_ids(grant)) == {"builtin", "codex", "cursor", "dsh"}
    for kind, requirement, expected in (
        ("codex", "app_tools", "CAPABILITY_UNSUPPORTED"),
        ("codex", "native_checks", "CAPABILITY_UNSUPPORTED"),
        ("claude", "native_checks", "CAPABILITY_UNSUPPORTED"),
        ("antigravity", None, "BACKEND_UNAVAILABLE"),
        ("claude", None, "BACKEND_UNAVAILABLE"),
    ):
        with pytest.raises(AgentRequestError) as raised:
            _delegate(owner, kind, requires=requirement)
        assert raised.value.error.code == expected
    with owner.access() as client:
        assert not client.list_tasks().tasks and not client.list_sessions().sessions
    assert attempts == []


def test_auth_failure_stays_local_and_a_retry_can_recover(start):
    owner, attempts = start(ModelConfig())
    receipt = owner.delegate_task("conversation", "branch", AgentDelegationRequest(
        task="login", executor="codex"
    ))
    assert _task(owner, receipt).error.code == "AUTH_REQUIRED"
    rows = {row["id"]: row for row in owner.snapshot()["executors"]}
    assert rows["codex"]["authentication"] == "required"
    assert rows["claude"]["authentication"] == "unknown"
    assert _task(owner, _delegate(owner, "codex")).status == "succeeded"
    row = next(r for r in owner.snapshot()["executors"] if r["id"] == "codex")
    assert row["lastObserved"] == "succeeded" and row["authentication"] == "unknown"
    assert not attempts


def test_cancel_during_pi_preparation_does_not_break_direct_dispatch(start):
    owner, _ = start(ModelConfig())
    started = threading.Event()
    release = threading.Event()

    def prepare(interrupted):
        started.set()
        assert release.wait(5)
        assert interrupted()
        raise OSError("cancelled")

    owner._setup.registry.prepare_runtime = prepare
    receipt = _delegate(owner, "builtin", requires="native_checks")
    assert started.wait(5)
    try:
        with owner.access() as client:
            client.cancel_task(receipt.task_id)
    finally:
        release.set()
    assert _task(owner, receipt).status == "cancelled"
    assert owner.snapshot()["executors"][0]["installation"] == "deferred"
    followup = owner.dispatch_task(
        UI_ORIGIN, effort="heavy", text="continue", request_id="direct", executor="codex"
    )
    assert _task(owner, followup).status == "succeeded"


def test_recovered_queue_keeps_its_original_installation(start, programs, tmp_path):
    owner, attempts = start(ModelConfig())
    service = owner._service
    with service._cv:
        receipt = _delegate(owner, "codex")
        service.queue_paused = True
    owner.close()
    original = programs["codex"]
    programs["codex"] = tmp_path / "moved.exe"
    programs["codex"].touch()
    new_owner, _ = start(ModelConfig())
    with pytest.raises(AgentRequestError) as raised:
        new_owner.resume_queue()
    assert raised.value.error.code == "SESSION_BACKEND_MISMATCH"
    assert new_owner.snapshot()["queuePaused"]
    assert not new_owner.snapshot()["queueNeedsBuiltin"]
    with new_owner.access() as client:
        assert client.get_task(receipt.task_id).status == "queued"
    programs["codex"] = original
    new_owner.resume_queue()
    assert _task(new_owner, receipt).status == "succeeded"
    assert not attempts


def test_legacy_binding_and_moved_program_cannot_fall_back_to_pi(start, programs, tmp_path):
    owner, _ = start(ModelConfig())
    task = _task(owner, _delegate(owner, "codex"))
    record = owner._service._session_record(task.session_id)
    registry = owner._setup.registry
    legacy = dict(record, modelRef=record["executorRef"])
    del legacy["executorId"], legacy["executorRef"]
    session = AgentSession.model_validate(legacy)
    assert "executorId" not in session.to_wire() and "executorRef" not in session.to_wire()
    assert registry.resolve(session).kind == "codex"
    programs["codex"] = tmp_path / "other.exe"
    programs["codex"].touch()
    for snapshot in (record, legacy):
        with pytest.raises(AgentRequestError) as raised:
            registry.resolve(AgentSession.model_validate(snapshot))
        assert raised.value.error.code == "SESSION_BACKEND_MISMATCH"
    programs.pop("codex")
    with pytest.raises(AgentRequestError) as raised:
        registry.resolve(session)
    assert raised.value.error.code == "BACKEND_UNAVAILABLE"


def test_unknown_executor_is_refused_without_a_task_or_a_substitute(start):
    owner, attempts = start(ModelConfig())
    for submit in (
        lambda: _delegate(owner, "gone"),
        lambda: _delegate(owner, "gone", requires="native_checks"),
        lambda: owner.dispatch_task(UI_ORIGIN, effort="heavy", text="inspect", request_id="direct", executor="gone"),
    ):
        with pytest.raises(AgentRequestError) as raised:
            submit()
        assert raised.value.error.code == "CAPABILITY_UNSUPPORTED"
        assert raised.value.error.details == {"reason": "executor_unknown", "executor": "gone"}
    with owner.access() as client:
        assert not client.list_tasks().tasks and not client.list_sessions().sessions
    assert attempts == []


def _rebind(service, session_id, kind):
    record = service._session_record(session_id)
    service._store.put("session", session_id, {**record, "executorId": kind, "executorRef": f"external:{kind}:x"})


def test_stored_work_of_a_removed_executor_loads_and_fails_without_holding_the_queue(start):
    owner, attempts = start(ModelConfig())
    done = _task(owner, _delegate(owner, "claude"))
    service = owner._service
    with service._cv:
        removed, kept = _delegate(owner, "codex"), _delegate(owner, "codex")
        service.queue_paused = True
        _rebind(service, done.session_id, "gone")
        _rebind(service, service._task(removed.task_id).session_id, "gone")
    owner.close()
    new_owner, _ = start(ModelConfig())
    new_owner.resume_queue()
    failed = _task(new_owner, removed)
    assert failed.status == "failed" and failed.error.details["reason"] == "executor_unknown"
    assert _task(new_owner, kept).result.summary == "codex"
    for options in ({}, {"requires": "app_tools"}):
        with pytest.raises(AgentRequestError) as raised:
            _delegate(new_owner, None, continue_from=done.task_id, **options)
        assert raised.value.error.details["reason"] == "executor_unknown"
    assert attempts == []
