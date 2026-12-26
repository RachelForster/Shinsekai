"""Regression checks for host state shared by the external executors."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace as NS
from unittest.mock import Mock

import pytest

from application.agent.execution.dispatch_tasks import _Execution
from application.agent.execution.limit_task_budget import AgentTaskBudget
from application.agent.execution.record_task_events import AgentTaskRecords
from application.agent.execution.respond_input import _option_value
from application.agent.runtime import AgentRuntime
from application.agent.worker import Worker
from sdk.agent import AgentInputOption, AgentInputRequest, AgentRequestError, AgentTaskStatus


def test_spoken_options_accept_values_positions_and_unique_labels():
    request = AgentInputRequest(
        input_request_id="q1", kind="question", question="Which database?",
        options=tuple(AgentInputOption(value=f"o{i}", label=label)
                      for i, label in enumerate(("SQLite", "Other", "Other"), 1)),
    )
    for text in (" SQLite ", "sqlite", "1", "o1"):
        assert _option_value(request, text) == "o1"
    for text in ("Other", "4", "none"):
        with pytest.raises(AgentRequestError):
            _option_value(request, text)
    assert _option_value(request, "o2") == "o2"


@pytest.mark.parametrize("policy", ["ask", "escalate", "stop"])
def test_wait_time_is_never_charged_or_carried_over(monkeypatch, policy):
    active = _Execution("t", "a", 0)
    task = NS(task_id="t", status="running", limits=NS(wall_time_ms=120000))
    owner = NS(_active_for=lambda _: active, _append=Mock(), _budget_policy=lambda t: policy,
               _request_escalation=Mock())

    def change(task, status):
        task.status = AgentTaskStatus(status)
        return task

    owner._update = change
    clock = NS(monotonic=Mock(side_effect=[63, 2063, 2070, 2080]))
    monkeypatch.setattr("application.agent.execution.record_task_events.time", clock)
    for now in (2063, 2080):
        AgentTaskRecords._status(owner, task, "waiting_input")
        assert AgentTaskBudget._wall_time_error(owner, task, active, now*1000) is None
        AgentTaskRecords._status(owner, task, "running")
        elapsed = (now - active.started) * 1000
        assert AgentTaskBudget._wall_time_error(owner, task, active, elapsed) is None
    assert active.started == 2010
    assert active.budget_due is False
    owner._request_escalation.assert_not_called()


def test_install_removal_and_path_changes_and_queued_work(monkeypatch):
    before = {"basic": "a", "deep": "a", "executor:builtin": "a",
              "executor:claude": "old", "executor:codex": "moved"}
    after = {"basic": "a", "deep": "a", "executor:builtin": "a",
             "executor:antigravity": "new", "executor:codex": "current"}
    runtime = object.__new__(AgentRuntime)
    runtime.config_manager = object()
    runtime._setup = NS(model_ref="a", model_refs=before)
    monkeypatch.setattr("application.agent.runtime.resolve_profile_models",
                        lambda _: {k: NS(reference=v) for k, v in after.items()})
    changed = runtime._changed_profiles()
    assert changed == {"executor:claude", "executor:codex", "executor:antigravity"}
    session = NS(session_id="s", profile_id="deep", model_ref="old")
    client = NS(list_sessions=lambda **kw: NS(sessions=[session]),
                list_tasks=lambda **kw: NS(tasks=[NS(session_id="s", status="queued")]))
    assert runtime._busy(client, changed)
    session.model_ref = "a"
    assert not runtime._busy(client, changed)


def test_cancel_is_acknowledged_before_the_adapter_finishes_and_only_once():
    async def check():
        worker = object.__new__(Worker)
        worker.cancelling = None
        worker.attempt_id = "a"
        worker.active = asyncio.create_task(asyncio.sleep(10))
        started = asyncio.Event()
        release = asyncio.Event()
        calls = []

        async def cancel(attempt):
            calls.append(attempt)
            started.set()
            await release.wait()

        worker.backend = NS(cancel=cancel)
        for attempt in ("wrong", "a", "a"):
            reply = await asyncio.wait_for(worker._handle("task.cancel", {"attemptId": attempt}), 0.5)
            assert reply == {"accepted": True}
        await asyncio.wait_for(started.wait(), 1)
        assert not worker.active.done() and calls == ["a"]
        release.set()
        await worker.cancelling
        await asyncio.gather(worker.active, return_exceptions=True)
        assert worker.active.cancelled()

    asyncio.run(check())
