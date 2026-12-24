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

from sdk.agent import AgentError, AgentTask
from application.agent.execution.record_task_events import AgentTaskRecords
from application.agent.record_work_plan import WORK_PLAN_TOOL


class AgentTaskBudget(AgentTaskRecords):
    def _budget_policy(self, task: AgentTask) -> str:
        profile = self._session_record(task.session_id)["profile"]
        policy = profile.get("budgetExhausted", "stop")
        if policy == "escalate" and not self._can_escalate(task):
            return "stop"
        return policy

    def _active_for(self, task_id: str):
        active = self._active
        return active if active is not None and active.task_id == task_id else None

    def _spend_tool_call(self, task_id: str) -> str | None:
        """Admit one more tool call, or return why it is blocked. Holds ``_cv``."""
        task = self._task(task_id)
        active = self._active_for(task_id)
        if active is not None and active.escalation is not None:
            return "The task manager is handing this task to the full executor"
        if active is not None and active.budget_due:
            return self._budget_reached(task, "wallTimeMs")
        limit = task.limits.max_tool_calls
        if limit is None:
            return None
        used = sum(row["name"] != WORK_PLAN_TOOL for row in self._store.tool_calls(task_id))
        if used < limit + (active.extra_calls if active else 0):
            return None
        return self._budget_reached(task, "maxToolCalls")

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
        if window is None:
            return None
        limit = window + active.extra_wall_ms
        if elapsed_ms < limit:
            return None
        policy = self._budget_policy(task)
        if policy == "escalate":
            self._request_escalation(task.task_id, "budget", {"limit": "wallTimeMs"})
            return None
        if policy == "ask" and (
            elapsed_ms < limit + window or task.status == "waiting_input"
        ):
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
