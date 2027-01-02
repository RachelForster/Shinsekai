"""Background polling of the delegation host, only while there is something to hear.

One round lists the chat's tasks first and then reads its deliveries: a task's result is
written together with its final state, so a round that sees the last task finish also sees
its report. The poller runs a round at startup, then once a second while a task is unfinished,
a new delivery came in or an acknowledgement is due, and otherwise sleeps until woken (a task
was handed over, answered or cancelled; a report was heard or closed). While reports wait for
an idle pipeline or for do-not-disturb to end, it only ticks locally, without host calls.

A context invalidation (revert, clear) is sent to the host once from this thread; a failure is
logged and not retried, since every call moves the host's context on.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from typing import Any

from application.chat.delegation.reporter import AgentReporter
from sdk.agent import (
    AgentDelegatedTaskPage,
    AgentDelegationRequest,
    AgentRequestError,
    AgentTask,
    AgentTaskReceipt,
)

logger = logging.getLogger(__name__)

POLL_INTERVAL_SEC = 1.0
MAX_BACKOFF_SEC = 30.0
DELIVERY_PAGE = 100
RECENT_TASKS = 10


class DeliveryPoller:
    """Drives an :class:`AgentReporter` from the host's task list and delivery inbox."""

    def __init__(
        self,
        *,
        requester: Any,
        inbox: Any,
        reporter: AgentReporter,
        conversation_id: str,
        interval: float = POLL_INTERVAL_SEC,
    ) -> None:
        self._requester = requester
        self._inbox = inbox
        self._reporter = reporter
        self._conversation_id = conversation_id
        self._interval = float(interval)
        self._wake = threading.Event()
        self._stopped = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()
        self._need_poll = True  # one round at startup
        self._failures = 0
        self._invalidations: list[str] = []
        self._round = threading.Lock()  # held while a cycle runs
        self._paused = False

    # -- control --------------------------------------------------------------------------
    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="agent-report-poller", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 2.0) -> None:
        self._stopped.set()
        self._wake.set()
        thread, self._thread = self._thread, None
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout)

    def wake(self, *, poll: bool = False) -> None:
        """Run a cycle now; ``poll``: also ask the host (a task was handed over or changed)."""
        if poll:
            self._need_poll = True
        self._wake.set()

    def pause(self, timeout: float = 2.0) -> None:
        """No cycle runs until :meth:`resume`; waits (up to ``timeout``) for one under way to end."""
        self._paused = True
        if self._round.acquire(timeout=timeout):
            self._round.release()

    def resume(self) -> None:
        """Run again, starting with a host round (the history may sit in a new database now)."""
        self._paused = False
        self.wake(poll=True)

    def invalidate_origin(self, reason: str) -> None:
        """Tell the host, once and from the polling thread, that this context was closed."""
        with self._lock:
            self._invalidations.append(str(reason or ""))
        self.wake()

    # -- one cycle ------------------------------------------------------------------------
    def step(self) -> float | None:
        """Run one cycle; returns the wait before the next one (None: until woken)."""
        with self._round:
            return None if self._paused else self._cycle()

    def _cycle(self) -> float | None:
        self._send_invalidations()
        polled = True
        if self._need_poll or self._reporter.has_ack_due():
            polled = self.poll_once()
        try:
            waiting = self._reporter.pump()
        except Exception:
            logger.exception("Agent report scheduling failed", extra={"event": "chat.agent_report.pump_failed"})
            waiting = False
        if not polled:
            return min(MAX_BACKOFF_SEC, self._interval * (2 ** min(self._failures, 5)))
        return self._interval if (self._need_poll or waiting) else None

    def poll_once(self) -> bool:
        """Tasks first, then deliveries, then acknowledgements; False on a host error."""
        try:
            page = self._requester.list_agent_tasks(recent=RECENT_TASKS)
            self._reporter.note_tasks(page)
            deliveries = tuple(self._inbox.read_deliveries(limit=DELIVERY_PAGE))
            full = len(deliveries) >= DELIVERY_PAGE
            new, again = self._reporter.receive(deliveries, complete=not full)
            for delivery_id in again:  # closed here before: the host missed the acknowledgement
                self._ack_again(delivery_id)
            acked = self._reporter.ack_due(self._inbox)
        except AgentRequestError as error:
            self._failed(error.error.code)
            return False
        except Exception:
            logger.exception("Agent delegation poll failed", extra={"event": "chat.agent_report.poll_failed"})
            self._failed("UNEXPECTED")
            return False
        self._failures = 0
        self._need_poll = bool(self._reporter.active_tasks() or new or full or not acked)
        return True

    def _ack_again(self, delivery_id: str) -> None:
        try:
            self._inbox.ack_delivery(delivery_id)
        except AgentRequestError as error:
            if error.error.retryable:
                raise  # the whole round is retried; the host sends it again until it hears us
            logger.warning("Agent report acknowledgement refused", extra={
                "event": "chat.agent_report.ack_failed", "error_code": error.error.code})

    def _failed(self, code: str) -> None:
        self._failures += 1
        if self._failures == 1:
            logger.warning("Agent delegation poll failed", extra={
                "event": "chat.agent_report.poll_failed", "error_code": code})

    def _send_invalidations(self) -> None:
        with self._lock:
            reasons, self._invalidations = self._invalidations, []
        for reason in reasons:
            try:
                self._inbox.invalidate_origin(
                    conversation_id=self._conversation_id, branch_id=self._reporter.branch_id, reason=reason
                )
            except Exception as error:
                code = getattr(getattr(error, "error", None), "code", type(error).__name__)
                logger.warning("Agent context invalidation failed; old reports stay refused locally", extra={
                    "event": "chat.agent_report.invalidate_failed", "error_code": code})
            self._need_poll = True

    def _run(self) -> None:
        while not self._stopped.is_set():
            try:
                delay = self.step()
            except Exception:
                logger.exception("Agent report poller cycle failed")
                delay = MAX_BACKOFF_SEC
            if self._stopped.is_set():
                return
            self._wake.wait(delay)
            self._wake.clear()


class PollingRequester:
    """The chat's requester for the role tools: wakes the poller after every change it makes."""

    def __init__(self, requester: Any, *, on_change: Callable[[str], None]) -> None:
        self._requester = requester
        self._on_change = on_change

    def __repr__(self) -> str:
        return "PollingRequester()"

    def request_agent(self, request: AgentDelegationRequest) -> AgentTaskReceipt:
        receipt = self._requester.request_agent(request)
        self._on_change(receipt.task_id)
        return receipt

    def get_agent_task(self, task_id: str) -> AgentTask:
        return self._requester.get_agent_task(task_id)

    def cancel_agent_task(self, task_id: str) -> AgentTask:
        task = self._requester.cancel_agent_task(task_id)
        self._on_change(task.task_id)
        return task

    def list_agent_tasks(self, *, recent: int = RECENT_TASKS) -> AgentDelegatedTaskPage:
        return self._requester.list_agent_tasks(recent=recent)

    def answer_agent_question(self, task_id: str, question_id: str, answer: str) -> AgentTask:
        task = self._requester.answer_agent_question(task_id, question_id, answer)
        self._on_change(task.task_id)
        return task


__all__ = ["DeliveryPoller", "POLL_INTERVAL_SEC", "PollingRequester"]
