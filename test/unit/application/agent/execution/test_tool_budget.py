"""Budget admission through the real service and store, without running a paid agent."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from application.agent.apply_approval_level import StepApprovals
from application.agent.execution.worker_slot import _Execution
from application.agent.management import AgentProfile, AgentService
from application.agent.record_work_plan import WORK_PLAN_TOOL, work_plan_tool
from core.agent.storage import AgentStore
from sdk.agent import (
    EXTERNAL_STEP_TOOL,
    AgentError,
    AgentHostToolCall,
    AgentHostToolResult,
    AgentLimits,
    AgentNativeToolCheck,
    AgentNativeToolSettlement,
    AgentResult,
    AgentTaskCompletion,
)
from test.unit.application.agent.gate_support import answer, pending_request, wait_for
from test.unit.application.agent.test_management import client_session, host_tool, submit


@pytest.fixture
def job(tmp_path):
    """Control callbacks explicitly so two admissions can race at a known boundary."""
    calls = []
    path = tmp_path / "sample"
    path.write_bytes(b"test")

    def record(task, call):
        calls.append(call.call_id)
        if call.arguments["value"] < 0:
            raise RuntimeError("failure after dispatch")
        return AgentHostToolResult(call_id=call.call_id, ok=True, data=call.arguments)

    def launch(limit=1, policy="stop"):
        profile = AgentProfile(
            tool_names=("test.record", WORK_PLAN_TOOL), tool_gate=True,
            limits=AgentLimits(max_tool_calls=limit, wall_time_ms=60000),
            budget_exhausted=policy, input_timeout_ms=5000,
        )
        owner = AgentService(
            tmp_path / "agent.sqlite", profiles=(profile,),
            tools=(host_tool(record, effect="read"), work_plan_tool()),
            authorized_roots=lambda: [str(tmp_path)], approvals=StepApprovals(lambda: "full"),
        )
        services.append(owner)
        client, session = client_session(owner)
        task_id = submit(client, session).task_id
        active = _Execution(task_id, "attempt", time.monotonic())
        with owner._cv, owner._store.transaction():
            owner._slots[0].active = active
            task = owner._update(owner._task(task_id), attemptId=active.attempt_id)
            owner._status(task, "running")
        return SimpleNamespace(
            owner=owner, client=client, task=task_id, active=active, calls=calls,
            count=lambda: owner._store.tool_count(task_id),
            invoke=lambda call: owner._invoke_tool(task_id, call),
            check=lambda key, **extra: owner._check_native_tool(
                task_id, AgentNativeToolCheck(
                    call_id=key, tool_name="read", arguments={"path": str(path)}, **extra,
                ),
            ),
            settle=lambda key, **extra: owner._settle_native_tool(
                task_id, AgentNativeToolSettlement(call_id=key, tool_name="read", **extra),
            ),
        )

    services = []
    yield launch
    for owner in services:
        owner.close()


def host(key, value=1, name="test.record"):
    return AgentHostToolCall(call_id=key, name=name, arguments={"value": value})


def test_denied_invalid_and_plan_calls_leave_full_budget_and_replay_safely(job, monkeypatch):
    run = job()
    assert run.invoke(host("unknown", name="other")).error.code == "TOOL_DENIED"
    assert run.invoke(host("invalid", "bad")).error.code == "INVALID_REQUEST"
    with monkeypatch.context() as m:
        def refuse(task_id, call, kind):
            return run.owner._tool_error(call, "TOOL_DENIED", "declined", state="not_applied")

        m.setattr(run.owner, "_user_refusal", refuse)
        denied = run.invoke(host("no"))
    assert run.invoke(host("no")) == denied
    assert run.count() == 0
    done = run.invoke(host("yes"))
    assert done.ok and run.invoke(host("yes")) == done
    assert run.invoke(host("yes", 2)).error.code == "IDEMPOTENCY_CONFLICT"
    assert run.invoke(AgentHostToolCall(
        call_id="step", name=WORK_PLAN_TOOL, arguments={"steps": [{"title": "done", "status": "completed"}]},
    )).ok
    assert run.owner._check_native_tool(
        run.task, AgentNativeToolCheck(call_id="permission", tool_name=EXTERNAL_STEP_TOOL),
    ).allow
    assert run.active.abort_error is None
    assert run.calls == ["yes"] and run.count() == 1
    assert len(run.owner._store.tool_calls(run.task)) == 5


def test_executed_failure_is_replayed_without_rerunning_or_refunding(job):
    run = job()
    failed = run.invoke(host("failed", -1))
    assert not failed.ok and run.invoke(host("failed", -1)) == failed
    assert run.invoke(host("next")).error.code == "LIMIT_EXCEEDED"
    assert run.calls == ["failed"] and run.count() == 1


def test_same_arguments_new_id_is_new_work_and_source_ids_do_not_collide(job):
    run = job(limit=3)
    assert run.invoke(host("one")).ok
    assert run.check("one").allow
    assert not run.check("one").allow
    assert run.check("two").allow
    assert run.count() == 3
    assert not run.check("three").allow
    assert run.active.abort_error.code == "LIMIT_EXCEEDED"


def test_batch_uses_one_call_with_independent_checks_and_settlements(job):
    run = job()
    assert run.check("file-a", operation_id="patch", more_checks=True).allow
    assert run.count() == 0
    assert run.check("file-b", operation_id="patch").allow
    # Further checks of the same operation still go through authorization at the limit.
    assert run.check("recheck", operation_id="patch").allow
    run.owner._settle_native_tool(
        run.task, AgentNativeToolSettlement(call_id="file-a", tool_name="edit"),
    )
    assert run.owner._store.tool_call(run.task, "native:file-a")["result"] is None
    for key in ("file-a", "file-b", "recheck"):
        run.settle(key)
        run.settle(key, is_error=True)
        row = run.owner._store.tool_call(run.task, "native:" + key)
        assert AgentHostToolResult.model_validate_json(row["result"]).ok
    assert run.count() == 1
    assert not run.check("file-c", operation_id="next").allow


def test_declined_batch_never_consumes_the_last_unit(job):
    run = job()
    assert run.check("a", operation_id="batch", more_checks=True).allow
    denied = run.owner._check_native_tool(
        run.task, AgentNativeToolCheck(call_id="b", operation_id="batch", tool_name="read", arguments={}),
    )
    assert not denied.allow
    run.settle("a", is_error=True)
    assert run.count() == 0
    assert run.check("other").allow and run.count() == 1


def test_two_host_admissions_cannot_both_take_the_last_slot(job, monkeypatch):
    run = job()
    barrier = threading.Barrier(2, timeout=4)

    def accept(*args):
        barrier.wait()
        return None

    monkeypatch.setattr(run.owner, "_user_refusal", accept)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run.invoke, (host("a"), host("b"))))
    assert [result.error.code for result in results if not result.ok] == ["LIMIT_EXCEEDED"]
    assert len(run.calls) == run.count() == 1
    assert not run.owner._inflight


def test_two_simultaneous_fresh_calls_ask_once_for_a_shared_extra_window(job, monkeypatch):
    run = job(limit=2, policy="ask")
    assert run.check("a").allow and run.check("b").allow
    barrier = threading.Barrier(2, timeout=4)

    def accept(*args):
        barrier.wait()
        return None

    monkeypatch.setattr(run.owner, "_user_refusal", accept)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(run.invoke, host(key)) for key in ("c", "d")]
        answer(run.client, run.task, True, key="agent.confirm.continueBudget")
        assert all(f.result(timeout=8).ok for f in futures)
    requests = [e for e in run.client.read_events(run.task).events if e.type == "input.requested"]
    assert len(requests) == 1
    assert run.active.extra_calls == 2 and run.active.extra_wall_ms == 60000
    assert run.count() == 4


def test_cancel_during_renewal_does_not_admit_pending_call(job):
    run = job(policy="ask")
    assert run.check("already-running").allow
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(run.invoke, host("pending"))
        wait_for(lambda: pending_request(run.client, run.task))
        run.client.cancel_task(run.task)
        assert not future.result(timeout=8).ok
    assert not run.calls and not run.owner._inflight
    assert run.count() == 1 and run.active.extra_calls == 0


@pytest.mark.parametrize("status", ["succeeded", "interrupted", "cancelled"])
def test_terminal_duplicates_and_reopen_keep_original_debit(job, status):
    run = job()
    assert run.check("read").allow
    if status == "succeeded":
        run.settle("read")
    elif status == "cancelled":
        run.client.cancel_task(run.task)
    completion = AgentTaskCompletion(
        status=status, result=AgentResult(summary="end"),
        error=AgentError(code="WORKER_LOST", message="closed") if status == "interrupted" else None,
    )
    with run.owner._cv, run.owner._store.transaction():
        run.owner._finish(run.owner._task(run.task), completion)
        run.owner._finish(run.owner._task(run.task), completion)
    assert run.client.get_task(run.task).status == status
    assert run.count() == 1
    db = run.owner._store.path
    run.owner.close()
    again = AgentStore(db)
    try:
        assert again.tool_count(run.task) == 1
        assert again.tool_count("different-task") == 0
    finally:
        again.close()


def test_reported_external_operation_is_counted_with_or_without_its_check(job):
    run = job(limit=2)
    assert run.check("approved", operation_id="a").allow

    def report(seq, original, status="succeeded"):
        run.owner._notification("task.event", {"taskId": run.task, "event": {
            "attemptId": "attempt", "workerSeq": seq, "type": "activity.updated",
            "timestamp": "2026-12-19T02:03:04Z",
            "payload": {"activityId": f"tool:{original}", "kind": "tool", "name": "edit",
                        "operationId": original, "status": status},
        }})

    report(1, "a")
    report(1, "a")
    report(2, "a")
    report(3, "b", "running")
    report(4, "denied", "failed")
    assert run.count() == 1
    report(5, "b")
    report(6, "b")
    assert run.count() == 2 and run.active.abort_error is None
    report(7, "c")
    assert run.count() == 3 and run.active.abort_error.code == "LIMIT_EXCEEDED"
    assert not run.check("d").allow
    with run.owner._cv, run.owner._store.transaction():
        run.owner._finish(run.owner._task(run.task), AgentTaskCompletion(
            status="succeeded", result=AgentResult(summary="late success"),
        ))
    assert run.client.get_task(run.task).error.code == "LIMIT_EXCEEDED"


def test_renewal_exception_releases_pending_id_without_charging(job, monkeypatch):
    run = job(policy="ask")
    assert run.check("read").allow

    def broken(*args):
        raise RuntimeError("renewal stopped")

    monkeypatch.setattr(run.owner, "_confirm_with_user", broken)
    with pytest.raises(RuntimeError, match="renewal stopped"):
        run.invoke(host("next"))
    assert not run.owner._inflight and not run.active.renewing_budget
    assert run.count() == 1 and not run.calls


def test_budget_and_audit_are_rolled_back_together(job, monkeypatch):
    run = job()
    original = run.owner._append

    def broken(task, kind, payload):
        if kind == "tool.started":
            raise RuntimeError("unable to persist")
        return original(task, kind, payload)

    with monkeypatch.context() as m:
        m.setattr(run.owner, "_append", broken)
        with pytest.raises(RuntimeError, match="unable to persist"):
            run.invoke(host("retry"))
    assert run.count() == 0 and not run.owner._store.tool_calls(run.task)
    assert not run.owner._inflight and not run.calls
    assert run.invoke(host("retry")).ok and run.count() == 1
