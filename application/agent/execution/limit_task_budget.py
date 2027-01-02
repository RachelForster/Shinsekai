"""Tool-call and wall-time budgets of an Agent task, per profile policy.

``budgetExhausted`` in the session's profile snapshot decides what happens at
the limit:

- ``stop`` (assistant drawer): the task ends with ``LIMIT_EXCEEDED`` as before;
- ``escalate`` (quick): no new operation runs; the task manager hands the task
  to the full executor (once; a handoff never escalates again);
- ``ask`` (deep): the next tool call waits until the user chooses to continue
  (one more budget window) or stop.
"""

from __future__ import annotations

from contextlib import contextmanager

from sdk.agent import AgentError, AgentNativeToolCheck, AgentTask
from application.agent.execution.record_task_events import AgentTaskRecords


def native_operation(check: AgentNativeToolCheck) -> str | None:
    """Group only explicitly identified executor operations. Never infer from arguments."""
    if check.operation_id is None:
        return "native:" + check.call_id
    # Earlier checks authorize individual files. Nothing can run until the last one.
    return None if check.more_checks else "external:" + check.operation_id


class AgentTaskBudget(AgentTaskRecords):
    def _budget_policy(self, task: AgentTask) -> str:
        profile = self._session_record(task.session_id)["profile"]
        policy = profile.get("budgetExhausted", "stop")
        if policy == "escalate" and not self._can_escalate(task):
            return "stop"
        return policy

    @contextmanager
    def _tool_transaction(self, task: AgentTask, operation_id: str | None):
        """Hold the admission lock from the final budget check through begin_tool.

        A renewal may wait on input and release the lock. Never open a database
        transaction across that wait. Callers revalidate consent before committing.
        """
        with self._cv:
            blocked = self._check_budget(task, operation_id) if operation_id is not None else None
            with self._store.transaction():
                yield blocked

    def _check_budget(self, task: AgentTask, operation_id: str) -> str | None:
        task_id = task.task_id
        active = self._active_for(task_id)
        while True:
            current = self._task(task_id)
            if (
                self._closing or current.attempt_id != task.attempt_id
                or current.status not in ("running", "waiting_input")
                or self._active_for(task_id) is not active
            ):
                return "Task is not accepting tool calls"
            if active and active.abort_error:
                return active.abort_error.message
            if active and active.escalation is not None:
                return "The task manager is handing this task to the full executor"
            if active and active.renewing_budget:
                self._cv.wait(timeout=0.1)
                continue
            limit = task.limits.max_tool_calls
            if active and active.budget_due:
                reached = "wallTimeMs"
            elif limit is not None and self._store.tool_count(task_id) >= (
                limit + (active.extra_calls if active else 0)
            ):
                if self._store.tool_counted(task_id, operation_id):
                    return None
                reached = "maxToolCalls"
            else:
                return None
            if active:
                active.renewing_budget = True
            try:
                blocked = self._budget_reached(task, reached)
                if blocked is not None:
                    return blocked
            finally:
                if active:
                    active.renewing_budget = False
                    self._cv.notify_all()
            # Re-check the task, the new window and the other limit after a wait.

    def _budget_reached(self, task: AgentTask, limit: str) -> str | None:
        active = self._active_for(task.task_id)
        policy = self._budget_policy(task)
        if policy == "escalate":
            self._request_escalation(task.task_id, "budget", {"limit": limit})
            return "The quick budget is used up; the task manager is handing the task over"
        if policy == "ask":
            answer = self._confirm_with_user(
                task.task_id,
                "agent.confirm.continueBudget",
                {
                    "toolCalls": str(task.limits.max_tool_calls or ""),
                    "minutes": str((task.limits.wall_time_ms or 0) // 60000),
                },
                "The agent used up its budget. Let it continue for another round?",
            )
            if answer is None:
                return "Waiting for the user's decision on the budget"
            if answer and active is not None:
                active.extra_calls += task.limits.max_tool_calls or 0
                active.extra_wall_ms += task.limits.wall_time_ms or 0
                active.budget_due = False
                return None
        message = (
            "Agent wall time limit was reached"
            if limit == "wallTimeMs"
            else "Agent tool call limit was reached"
        )
        if active is not None:
            active.abort_error = AgentError(
                code="LIMIT_EXCEEDED", message=message, details={"limit": limit}
            )
            self._cv.notify_all()
        return message

    def _wall_time_error(self, task: AgentTask, active, elapsed_ms: float) -> AgentError | None:
        """Dispatcher check; ``None`` while the task may keep running."""
        window = task.limits.wall_time_ms
        if window is None or task.status in ("waiting_input", "cancelling"):
            return None
        limit = window + active.extra_wall_ms
        if elapsed_ms < limit:
            return None
        policy = self._budget_policy(task)
        if policy == "escalate":
            self._request_escalation(task.task_id, "budget", {"limit": "wallTimeMs"})
            return None
        if policy == "ask" and elapsed_ms < limit + window:
            # Asked at the next tool call; a full silent window more stops it.
            active.budget_due = True
            return None
        return AgentError(
            code="LIMIT_EXCEEDED",
            message="Agent wall time limit was reached",
            details={
                "limit": "wallTimeMs",
                "limitMs": limit,
                "elapsedMs": int(elapsed_ms),
            },
        )
