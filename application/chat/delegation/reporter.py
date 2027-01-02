"""Tell the user about each delegated task report once, at a moment that suits the chat.

Deliveries from the Agent host are stored by ``deliveryId`` in the session database
(:mod:`core.chat_history.agent_report_store`). Each open report gets one attempt at a time,
scheduled as a chat turn (``schedule_turn``) with the attempt ID as its dedupe key; the turn
waits for an idle pipeline and yields to the user.

Checkpoints of an attempt:

1. admission (the LLM worker takes the turn): it must still be pending and wanted, and
   do-not-disturb must be off; it becomes ``handed`` and is mapped to the turn;
2. the first output (``first_output_gate``): the same checks again, then ``started``;
3. the turn's settlement: heard -> ``completed`` and the report is closed as heard; cut off ->
   ``interrupted`` and told again later; nothing said -> ``failed`` and tried once more.

Only a closed report is acknowledged to the host, so a report that was cut off, expired or
lost to a crash is delivered again and replayed. After a restart, attempts that were under way
are judged from the stored reply of their turn before anything is replayed.

Do-not-disturb defers reports, questions and reminders: none is scheduled, admitted or shown
while it is on, and they are told once it ends. A running session behaviour (Novel Theater and
the like, see ``held``) holds them the same way.

A result the user asks to hear again from its task card is a ``manual`` attempt of its closed
report (:mod:`.report_replay`); it goes through the same checkpoints.

While the history is cleared the store may refuse for a moment (:class:`ReportStoreUnavailable`):
a turn meeting it is refused, and its attempt is left to the database being deleted.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from typing import Any

from application.chat.capabilities.contracts import TurnAdmissionDecision, TurnAdmissionRequest
from application.chat.delegation.report_replay import ReportReplays
from application.chat.delegation.report_text import TURN_SOURCE_BY_KIND, report_turn_text, task_board
from application.chat.delegation.report_verdict import (
    Verdict,
    judge_history,
    judge_outcome,
    judge_settlement,
)
from core.chat_history.agent_report_store import (
    ATTEMPT_COMPLETED,
    ATTEMPT_FAILED,
    ATTEMPT_HANDED,
    ATTEMPT_INTERRUPTED,
    ATTEMPT_PENDING,
    ATTEMPT_STARTED,
    ATTEMPT_VOID,
    LIVE_ATTEMPT_STATES,
    REPORT_DROPPED,
    REPORT_HEARD,
    REPORT_OPEN,
    AgentReportStore,
    NewReport,
    ReportAttempt,
    StoredReport,
)
from sdk.agent import AgentDelegatedTaskPage, AgentDelivery, AgentRequestError

logger = logging.getLogger(__name__)

AGENT_TURN_SOURCES = frozenset(TURN_SOURCE_BY_KIND.values())
MAX_FAILED_ATTEMPTS = 2
"""The first try and one retry when nothing was said."""
MAX_INTERRUPTED_ATTEMPTS = 3
"""Tries cut off by the user (or a close) before the report is given up."""
LOST_AFTER_SEC = 10.0
"""A pending attempt not taken by an idle pipeline for this long is scheduled again."""
_RUNNING = (ATTEMPT_HANDED, ATTEMPT_STARTED)
_REJECT = TurnAdmissionDecision(admitted=False, record_user_message=False)


class ReportStoreUnavailable(RuntimeError):
    """The session database is being replaced (history cleared); try again after the edit."""


def _wall_ms() -> int:
    return int(time.time() * 1000)


class AgentReporter:
    """Receives the role chat's task deliveries and tells the user about each exactly once."""

    def __init__(
        self,
        store: AgentReportStore | Callable[[], AgentReportStore],
        *,
        turn_service: Any,
        branch_id: str,
        locale: Callable[[], str],
        settlement_bound: Callable[[], bool] = lambda: False,
        held: Callable[[], bool] = lambda: False,
        on_work: Callable[[], None] = lambda: None,
        wall_ms: Callable[[], int] = _wall_ms,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        # A callable is asked on every use: clearing the history replaces the session database.
        self._store_source = store if callable(store) else (lambda: store)
        self._turn_service = turn_service
        self.branch_id = branch_id
        self._locale = locale
        self._settlement_bound = settlement_bound
        self._held = held  # cheap and lock-free: the first-output gate asks it under the service lock
        self._on_work = on_work
        self._wall_ms = wall_ms
        self._monotonic = monotonic
        self._lock = threading.Lock()
        self._turns: dict[int, str] = {}  # turn id -> attempt id, from admission to settlement
        self._refused: dict[int, str] = {}  # turn id -> why the first-output gate refused it
        self._queued: dict[str, float] = {}  # attempt id -> when it was last scheduled
        self._tasks: dict[str, Any] = {}  # latest task page, by task ID and root task ID
        self._known_tasks: set[str] = set()
        self._host_pending: frozenset[str] | None = None  # deliveries the host still holds
        self._void = self._store.voided_tasks(branch_id)
        self.replays = ReportReplays(
            self._store_source, branch_id=branch_id, is_void=self._is_void, wall_ms=wall_ms, on_work=on_work
        )

    @property
    def _store(self) -> AgentReportStore:
        return self._store_source()

    # -- what the host says ---------------------------------------------------------------
    def note_submitted(self, task_id: str) -> None:
        if task_id:
            with self._lock:
                self._known_tasks.add(task_id)

    def note_tasks(self, page: AgentDelegatedTaskPage) -> None:
        tasks: dict[str, Any] = {}
        for item in page.tasks:
            for task_id in (item.task.task_id, item.task.root_task_id):
                if task_id:
                    tasks[task_id] = item
        with self._lock:
            self._known_tasks.update(tasks)
            self._tasks = tasks

    def active_tasks(self) -> bool:
        """Is any delegated task of this chat still queued, running or waiting?"""
        return any(
            not item.task.status.is_terminal and not self._is_void(item.task.task_id, item.task.root_task_id)
            for item in self._tasks.values()
        )

    def board(self) -> tuple[dict[str, Any], ...]:
        """The tasks for the ``[Shinsekai:tasks]`` block; reverted ones are left out."""
        unique = {id(item): item for item in self._tasks.values()}.values()
        return task_board(
            item for item in unique if not self._is_void(item.task.task_id, item.task.root_task_id)
        )

    def receive(self, deliveries: Iterable[AgentDelivery], *, complete: bool = True) -> tuple[int, tuple[str, ...]]:
        """Store new deliveries; returns how many were new and closed ones the host sent again.

        ``complete``: the host returned all it holds, so an open question it no longer holds
        went stale (answered on the task card, expired or its task moved on).
        """
        delivered = tuple(deliveries)
        new, again = 0, []
        for delivery in delivered:
            if delivery.origin.branch_id != self.branch_id:
                continue
            task_ids = (delivery.task_id, delivery.root_task_id or "")
            with self._lock:
                self._known_tasks.update(task for task in task_ids if task)
            stored, created = self._store.receive(self._new_report(delivery), now_ms=self._wall_ms())
            if created:
                new += 1
                if self._is_void(*task_ids):
                    self._close(stored.delivery_id, REPORT_DROPPED, "void")
            elif stored.status != REPORT_OPEN and stored.acked:
                again.append(stored.delivery_id)
        if complete:
            self._host_pending = frozenset(delivery.delivery_id for delivery in delivered)
        if new:
            logger.info("Agent task reports received", extra={"event": "chat.agent_report.received", "count": new})
        return new, tuple(again)

    def _new_report(self, delivery: AgentDelivery) -> NewReport:
        request = delivery.input_request
        return NewReport(
            delivery_id=delivery.delivery_id,
            task_id=delivery.task_id,
            kind=delivery.kind,
            branch_id=delivery.origin.branch_id,
            delivery_json=json.dumps(delivery.to_wire(), ensure_ascii=False),
            root_task_id=delivery.root_task_id or "",
            context_epoch=delivery.origin.context_epoch,
            input_request_id=request.input_request_id if request is not None else "",
        )

    def _unacked(self) -> list[StoredReport]:
        return [report for report in self._store.unacked() if report.branch_id == self.branch_id]

    def has_ack_due(self) -> bool:
        return bool(self._unacked())

    def ack_due(self, inbox: Any) -> bool:
        """Tell the host about every closed report; False when one must be retried later.

        A refusal that will not change (the host forgot the delivery, the credential is gone)
        is not retried: a delivery the host still holds comes back and is acknowledged again.
        """
        done = True
        for report in self._unacked():
            try:
                inbox.ack_delivery(report.delivery_id)
            except AgentRequestError as error:
                logger.warning("Agent report acknowledgement failed", extra={
                    "event": "chat.agent_report.ack_failed", "error_code": error.error.code})
                if error.error.retryable:
                    done = False
                    continue
            self._store.mark_acked(report.delivery_id)
        return done

    # -- scheduling -----------------------------------------------------------------------
    def pump(self) -> bool:
        """Schedule a turn for every open report (and asked replay) without one; True while any waits."""
        open_reports = self._store.reports(status=REPORT_OPEN, branch_id=self.branch_id)
        replays = self.replays.pending()
        if not (open_reports or replays) or self._quiet():
            return bool(open_reports or replays)
        busy = bool(self._turn_service.is_active())
        waiting: list[tuple[StoredReport, ReportAttempt]] = []
        for report in open_reports:
            if self._stale(report):
                self._close(report.delivery_id, REPORT_DROPPED, "stale")
                continue
            attempt = self._live_attempt(report)
            if attempt is not None and attempt.state == ATTEMPT_PENDING:
                waiting.append((report, attempt))
        due: list[tuple[StoredReport, ReportAttempt]] = []
        for report, attempt in waiting + replays:
            now = self._monotonic()
            with self._lock:
                last = self._queued.get(attempt.attempt_id)
                if last is not None and (busy or now - last < LOST_AFTER_SEC):
                    continue
                self._queued[attempt.attempt_id] = now
            due.append((report, attempt))
        for report, attempt in due:
            try:
                delivery = AgentDelivery.model_validate(json.loads(report.delivery_json))
                text = report_turn_text(delivery, locale=self._locale())
            except ValueError:  # a stored row this version cannot read: never retried
                self._close(report.delivery_id, REPORT_DROPPED, "unreadable")
                self._store.move_attempt(attempt.attempt_id, ATTEMPT_VOID, from_states=(ATTEMPT_PENDING,),
                                         now_ms=self._wall_ms(), reason="unreadable")
                continue
            source = TURN_SOURCE_BY_KIND.get(report.kind, TURN_SOURCE_BY_KIND["result"])
            if not self._turn_service.schedule_turn(text, source=source, dedupe_key=attempt.attempt_id):
                with self._lock:
                    self._queued.pop(attempt.attempt_id, None)
        return any(self._store.reports(status=REPORT_OPEN, branch_id=self.branch_id)) or bool(self.replays.pending())

    def _live_attempt(self, report: StoredReport) -> ReportAttempt | None:
        attempts = self._store.attempts(report.delivery_id)
        live = next((attempt for attempt in attempts if attempt.live), None)
        if live is not None:
            return live
        mode = self._next_mode(report, attempts)
        if mode is None:
            return None
        return self._store.add_attempt(report.delivery_id, mode, now_ms=self._wall_ms())

    def _next_mode(self, report: StoredReport, attempts: list[ReportAttempt]) -> str | None:
        """``auto``, ``retry`` or ``replay``; None (and the report closed) once tries ran out."""
        tried = [attempt for attempt in attempts if attempt.state in (ATTEMPT_FAILED, ATTEMPT_INTERRUPTED)]
        failed = sum(attempt.state == ATTEMPT_FAILED for attempt in tried)
        cut = [attempt for attempt in tried if attempt.state == ATTEMPT_INTERRUPTED]
        if failed >= MAX_FAILED_ATTEMPTS:
            self._close(report.delivery_id, REPORT_DROPPED, "failed")
            return None
        if len(cut) >= MAX_INTERRUPTED_ATTEMPTS:
            heard_some = any(attempt.reason == Verdict.PARTIAL.value for attempt in cut)
            self._close(report.delivery_id, REPORT_HEARD if heard_some else REPORT_DROPPED, "interrupted")
            return None
        if not tried:
            return "auto"
        return "retry" if tried[-1].state == ATTEMPT_FAILED else "replay"

    # -- checkpoints ----------------------------------------------------------------------
    def admit(self, request: TurnAdmissionRequest) -> TurnAdmissionDecision | None:
        """Admission of a task turn: take its pending attempt, or refuse a stale or deferred one."""
        key = str(request.turn_key or "")
        if str(request.source or "") not in AGENT_TURN_SOURCES or not key:
            return None
        try:
            return self._admit(key, request)
        except ReportStoreUnavailable:
            return _REJECT

    def _admit(self, key: str, request: TurnAdmissionRequest) -> TurnAdmissionDecision:
        attempt = self._store.attempt(key)
        if attempt is None:
            return _REJECT  # not an attempt of this chat (the history was cleared meanwhile)
        with self._lock:
            self._queued.pop(key, None)
        report = self._store.report(attempt.delivery_id)
        now = self._wall_ms()
        if report is None or not self.replays.wanted(report, attempt) or attempt.state != ATTEMPT_PENDING:
            return _REJECT  # a duplicate of a turn already taken, or a report closed meanwhile
        if self._quiet():
            self._store.move_attempt(key, ATTEMPT_VOID, from_states=(ATTEMPT_PENDING,), now_ms=now, reason="deferred")
            self.replays.deferred(attempt, now)
            self._on_work()
            return _REJECT
        if self._stale(report):
            self._close(report.delivery_id, REPORT_DROPPED, "stale")
            return _REJECT
        if not self._store.move_attempt(
            key, ATTEMPT_HANDED, from_states=(ATTEMPT_PENDING,), now_ms=now, history_turn_id=request.history_turn_id
        ):
            return _REJECT
        with self._lock:
            self._turns[int(request.turn_id or 0)] = key
        logger.info("Agent report turn admitted", extra={
            "event": "chat.agent_report.admitted", "kind": report.kind, "mode": attempt.mode,
            "queued_ms": max(0, now - report.received_at_ms)})  # R06: how long reports wait for the chat
        return TurnAdmissionDecision(admitted=True, record_user_message=False)

    def first_output_gate(self, turn: Any, *, quiet: bool, claim: bool) -> bool:
        """Before a task turn's first line; runs under the turn service lock, so never calls it."""
        key = self._turns.get(int(turn.id))
        if key is None:
            return True
        try:
            reason = "deferred" if quiet or self._held() else self._refusal(key, claim=claim)
        except ReportStoreUnavailable:
            reason = "void"
        if reason:
            self._refused[int(turn.id)] = reason
            return False
        return True

    def _refusal(self, key: str, *, claim: bool) -> str:
        attempt = self._store.attempt(key)
        report = self._store.report(attempt.delivery_id) if attempt is not None else None
        if attempt is None or report is None or attempt.state not in _RUNNING or not self.replays.wanted(report, attempt):
            return "void"
        if self._stale(report):
            return "stale"
        if claim and attempt.state == ATTEMPT_HANDED and not self._store.move_attempt(
            key, ATTEMPT_STARTED, from_states=(ATTEMPT_HANDED,), now_ms=self._wall_ms()
        ):
            return "void"
        return ""

    def on_turn_end(self, turn: Any, outcome: Any) -> None:
        """Turn listener: settle refused turns now, and every turn when playback is not wired."""
        turn_id = int(turn.id)
        if turn_id not in self._turns:
            return
        if turn_id in self._refused or not self._settlement_bound():
            self._finish(turn_id, judge_outcome(outcome))

    def on_settlement(self, settlement: Any) -> None:
        if not getattr(settlement, "provisional", False):
            self._finish(int(settlement.turn_id), judge_settlement(settlement))

    def _finish(self, turn_id: int, verdict: Verdict) -> None:
        with self._lock:
            key = self._turns.pop(turn_id, None)
            refusal = self._refused.pop(turn_id, None)
            if key is not None:
                self._queued.pop(key, None)
        if key is None:
            return
        now = self._wall_ms()
        try:
            if refusal is not None:
                self._store.move_attempt(key, ATTEMPT_VOID, from_states=_RUNNING, now_ms=now, reason=refusal)
                attempt = self._store.attempt(key)
                if refusal == "stale" and attempt is not None:
                    self._close(attempt.delivery_id, REPORT_DROPPED, "stale")
                elif refusal == "deferred":
                    self.replays.deferred(attempt, now)
            else:
                self._apply(key, verdict, now)
        except ReportStoreUnavailable:  # the attempt goes with the database being deleted
            logger.info("Agent report verdict dropped by a history clear", extra={
                "event": "chat.agent_report.verdict_dropped"})
        self._on_work()

    def _apply(self, key: str, verdict: Verdict, now: int) -> None:
        attempt = self._store.attempt(key)
        if attempt is None:
            return
        if verdict is Verdict.HEARD:
            if self._store.move_attempt(key, ATTEMPT_COMPLETED, from_states=_RUNNING, now_ms=now):
                self._close(attempt.delivery_id, REPORT_HEARD, "")
            return
        state = ATTEMPT_FAILED if verdict is Verdict.FAILED else ATTEMPT_INTERRUPTED
        self._store.move_attempt(key, state, from_states=_RUNNING, now_ms=now, reason=verdict.value)
        logger.info("Agent report not heard in full", extra={
            "event": "chat.agent_report.unheard", "verdict": verdict.value})

    # -- restart and context changes ------------------------------------------------------
    def recover(self, messages: Iterable[Mapping[str, Any] | Any]) -> None:
        """After a restart: judge attempts left under way from the stored replies of their turns."""
        history = list(messages)
        now = self._wall_ms()
        for attempt in self._store.attempts_in(LIVE_ATTEMPT_STATES):
            report = self._store.report(attempt.delivery_id)
            if report is None or report.branch_id != self.branch_id:
                continue
            if attempt.state == ATTEMPT_PENDING:  # never taken by a turn: nothing was heard
                self._store.move_attempt(
                    attempt.attempt_id, ATTEMPT_VOID, from_states=(ATTEMPT_PENDING,), now_ms=now, reason="restart"
                )
            else:
                self._apply(attempt.attempt_id, judge_history(history, attempt.history_turn_id), now)

    def invalidate(self, *, reason: str) -> tuple[str, ...]:
        """Revert or clear: drop this branch's open reports and refuse later ones of its tasks."""
        with self._lock:
            task_ids = set(self._known_tasks)
            self._queued.clear()
            self._tasks = {}
            self._host_pending = None
        for report in self._store.reports(branch_id=self.branch_id):
            task_ids.update(task for task in (report.task_id, report.root_task_id) if task)
        dropped = self._store.void_branch(
            self.branch_id, task_ids=task_ids, reason=reason, now_ms=self._wall_ms()
        )
        self._void = self._store.voided_tasks(self.branch_id)
        self._on_work()
        return dropped

    # -- helpers --------------------------------------------------------------------------
    def _quiet(self) -> bool:
        """Do-not-disturb is on, or a session behaviour holds the stage."""
        if self._held():
            return True
        remaining = getattr(self._turn_service, "quiet_remaining", None)
        return bool(callable(remaining) and remaining() > 0)

    def _is_void(self, *task_ids: str) -> bool:
        return any(task in self._void for task in task_ids if task)

    def _stale(self, report: StoredReport) -> bool:
        """A question or reminder the task no longer waits on."""
        if report.kind == "result":
            return False
        pending = self._host_pending
        if pending is not None and report.delivery_id not in pending:
            return True
        item = self._tasks.get(report.root_task_id) or self._tasks.get(report.task_id)
        if item is None:
            return False
        waiting = item.pending_input
        if item.task.status.is_terminal:
            return True
        return waiting is not None and waiting.input_request_id != report.input_request_id

    def _close(self, delivery_id: str, status: str, reason: str) -> None:
        if self._store.close_report(delivery_id, status, reason=reason, now_ms=self._wall_ms()):
            logger.info("Agent report closed", extra={
                "event": "chat.agent_report.closed", "status": status, "reason": reason})
            self._on_work()


__all__ = [
    "AGENT_TURN_SOURCES",
    "AgentReporter",
    "LOST_AFTER_SEC",
    "MAX_FAILED_ATTEMPTS",
    "MAX_INTERRUPTED_ATTEMPTS",
    "ReportStoreUnavailable",
]
