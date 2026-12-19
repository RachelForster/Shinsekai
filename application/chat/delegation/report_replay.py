"""Tell a finished task's result again when the user asks for it on the task's card.

Only the host sends the ``agent-report-replay`` command, for the user's click on the stage
card (``application/agent/delegation/replay_chat_task.py``); the role has no tool that reaches it. The
chat tells the task's latest stored result report again, as a ``manual`` attempt of that
report, through the same scheduler and checkpoints as any report (:mod:`.reporter`):

- one at a time: while a replay waits or is being told, asking again adds nothing;
- held like any report: do-not-disturb and a running session behaviour defer it, and a
  deferred try is followed by a new pending one, so it is told once they end;
- never for a task whose context was reverted or cleared (that also ends a waiting replay),
  and never retried on its own: a try that was cut off or failed is over, the user may ask
  again;
- a result not told yet is told as usual, and nothing is added.

A waiting replay does not outlive the chat process (a restart voids every pending attempt).
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping

from core.chat_history.agent_report_store import (
    ATTEMPT_PENDING,
    ATTEMPT_VOID,
    REPORT_OPEN,
    AgentReportStore,
    ReportAttempt,
    StoredReport,
)
from sdk.agent import AgentDelivery
from sdk.exception import AppError

REPLAY_COMMAND = "agent-report-replay"
REPLAY_MODE = "manual"


class ReplayUnavailable(AppError):
    """No result of the task can be told again here (none stored, reverted, or no delegation)."""

    def __init__(self) -> None:
        super().__init__(
            "agent_report_replay_unavailable",
            fallback_message="This task has no result the character can tell again.",
            http_status=409,
        )


def _readable(report: StoredReport) -> bool:
    try:
        AgentDelivery.model_validate(json.loads(report.delivery_json))
    except ValueError:
        return False
    return True


class ReportReplays:
    """The user's requests to hear a result again, kept as ``manual`` attempts in the store."""

    def __init__(
        self,
        store: Callable[[], AgentReportStore],
        *,
        branch_id: str,
        is_void: Callable[..., bool],
        wall_ms: Callable[[], int],
        on_work: Callable[[], None],
    ) -> None:
        self._store = store
        self._branch_id = branch_id
        self._is_void = is_void
        self._wall_ms = wall_ms
        self._on_work = on_work

    def request(self, payload: object) -> None:
        """Command handler: tell the result of ``payload["taskId"]`` (or its root task) again."""
        task_id = payload.get("taskId") if isinstance(payload, Mapping) else None
        root_task_id = payload.get("rootTaskId") if isinstance(payload, Mapping) else None
        if not isinstance(task_id, str) or not task_id.strip():
            raise ValueError("agent-report-replay needs a taskId")
        report = self._result(task_id.strip(), str(root_task_id or "").strip())
        if report is None or self._is_void(report.task_id, report.root_task_id) or not _readable(report):
            raise ReplayUnavailable()
        if report.status != REPORT_OPEN:  # an open one is told anyway
            self._store().add_attempt(report.delivery_id, REPLAY_MODE, now_ms=self._wall_ms(), closed=True)
        self._on_work()

    def _result(self, task_id: str, root_task_id: str) -> StoredReport | None:
        """The latest result report of ``task_id``, else of any attempt of ``root_task_id``."""
        results = [r for r in self._store().reports(branch_id=self._branch_id) if r.kind == "result"]
        exact = [r for r in results if r.task_id == task_id]
        related = [r for r in results if root_task_id and root_task_id in (r.task_id, r.root_task_id)]
        found = exact or related
        return found[-1] if found else None

    def wanted(self, report: StoredReport, attempt: ReportAttempt) -> bool:
        """May ``attempt`` of ``report`` still be told? An open report, or a replay still asked for."""
        if report.status == REPORT_OPEN:
            return True
        return (
            attempt.mode == REPLAY_MODE
            and report.kind == "result"
            and not self._is_void(report.task_id, report.root_task_id)
        )

    def pending(self) -> list[tuple[StoredReport, ReportAttempt]]:
        """Replays of this branch's closed reports waiting for a turn, oldest first."""
        store = self._store()
        waiting: list[tuple[StoredReport, ReportAttempt]] = []
        for attempt in store.attempts_in((ATTEMPT_PENDING,)):
            if attempt.mode != REPLAY_MODE:
                continue
            report = store.report(attempt.delivery_id)
            if report is None or report.branch_id != self._branch_id or report.status == REPORT_OPEN:
                continue
            if not self.wanted(report, attempt):
                store.move_attempt(
                    attempt.attempt_id, ATTEMPT_VOID, from_states=(ATTEMPT_PENDING,), now_ms=self._wall_ms(),
                    reason="void",
                )
                continue
            waiting.append((report, attempt))
        return waiting

    def deferred(self, attempt: ReportAttempt | None, now_ms: int) -> None:
        """Do-not-disturb or a behaviour deferred a replay: the user still waits for it."""
        if attempt is not None and attempt.mode == REPLAY_MODE:
            self._store().add_attempt(attempt.delivery_id, REPLAY_MODE, now_ms=now_ms, closed=True)


__all__ = ["REPLAY_COMMAND", "REPLAY_MODE", "ReplayUnavailable", "ReportReplays"]
