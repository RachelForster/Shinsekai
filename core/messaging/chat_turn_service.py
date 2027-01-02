"""Chat turn admission, batching, scheduling, and interruption orchestration.

This module owns the policy for accepting a new turn.  It deliberately
depends on callbacks instead of concrete LLM, TTS, queue, or UI classes so the
same service can be used by the desktop UI, streamed frontend, and headless
runtime.  Host-initiated turns follow :mod:`core.messaging.turn_schedule`.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable, Iterable

from core.messaging import turn_schedule as schedule
from core.messaging.chat_turn_types import BatchState, ChatTurnOptions, TurnHandle
from core.messaging.turn_agenda import ChatterGate, FirstOutputGate, TurnAgenda, log_dropped_turn
from core.messaging.turn_identity import SessionEpoch
from core.messaging.turn_lifecycle import BeginListener, EndListener, TurnLifecycle, TurnOutcome
from core.messaging.user_batch import UserBatch
from sdk.messages import USER_INPUT_SOURCE

logger = logging.getLogger(__name__)


class ChatTurnService:
    """Coordinate user input batching, turn scheduling and interruption.

    The service never imports Qt or application managers.  Runtime composition
    supplies small callbacks for queue delivery, LLM cancellation, playback,
    and status cleanup. Every turn it begins ends once with a
    :class:`~core.messaging.turn_lifecycle.TurnOutcome` (see :meth:`add_turn_listener`);
    :attr:`epoch` moves on when close, revert, reroll or clear makes earlier output stale.
    """

    def __init__(
        self,
        *,
        sink: Callable[..., None] | None = None,
        options: ChatTurnOptions | None = None,
        on_state_change: Callable[[BatchState], None] | None = None,
        cancel_current: Callable[[], None] | None = None,
        clear_buffered_delivery: Callable[[], None] | None = None,
        clear_pending: Iterable[Callable[[], None]] = (),
        stop_playback: Callable[[], None] | None = None,
        hide_status: Callable[[], None] | None = None,
        has_pending_work: Callable[[], bool] | None = None,
        has_queued_input: Callable[[], bool] | None = None,
        on_interrupted: Callable[[TurnHandle, float], None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        first_output_gate: FirstOutputGate | None = None,
        chatter_gate: ChatterGate | None = None,
    ) -> None:
        self._sink = sink or (lambda *_args, **_kwargs: None)
        self.options = options or ChatTurnOptions(interrupt_enabled=False)
        self._on_state_change = on_state_change
        self._cancel_current = cancel_current
        self._clear_buffered_delivery = clear_buffered_delivery
        self._clear_pending = tuple(clear_pending)
        self._stop_playback = stop_playback
        self._hide_status = hide_status
        self._has_pending_work = has_pending_work
        self._has_queued_input = has_queued_input  # delivered input the worker has not finished
        # Observer only: told which turn was interrupted and how long dispatching the stop took.
        self._on_interrupted = on_interrupted

        self._lock = threading.RLock()
        self._active = threading.Event()
        self._turn_counter = 0
        self._current_turn = TurnHandle(0, threading.Event(), threading.Event())
        self._lifecycle = TurnLifecycle()
        self.epoch = SessionEpoch()

        self._batch = UserBatch()
        self._agenda = TurnAgenda(clock, first_output_gate, chatter_gate)  # host turns wait here until idle
        self._awaiting_pickup = False  # no input probe: delivered input not taken yet
        self._closed = False

    def submit(
        self,
        text: str,
        *,
        attachments: list[dict[str, Any]] | None = None,
        source: str = USER_INPUT_SOURCE,
        ttl_sec: float | None = None,
        dedupe_key: str | None = None,
    ) -> BatchState:
        """Accept one processed message.

        User input is delivered immediately, or buffered and flushed by a timer
        in batch mode, and interrupts the active turn when that is enabled. Any
        other source goes to :meth:`schedule_turn` (where ``ttl_sec`` and
        ``dedupe_key`` apply): it never joins a user batch, which would leak a
        hidden instruction into the visible message, and never interrupts.
        """
        value = str(text or "")
        attachment_payloads = list(attachments or [])
        if not value and not attachment_payloads:
            return self.batch_state()

        normalized_source = schedule.normalize_source(source)
        if normalized_source != USER_INPUT_SOURCE:
            self.schedule_turn(
                value,
                attachments=attachment_payloads,
                source=normalized_source,
                ttl_sec=ttl_sec,
                dedupe_key=dedupe_key,
            )
            return self.batch_state()

        with self._lock:
            self._agenda.note_user_input()  # scheduled turns already handed over yield to it
        if self.options.interrupt_enabled and self.is_active():
            # The user's turn goes first; scheduled turns wait until it is over.
            self._stop(None, observe=True, dispatch=False)

        if not self.options.batch_enabled:
            self._deliver(value, attachment_payloads)
            return self.batch_state()

        with self._lock:
            if self._closed:
                return self._batch_state_locked()
            self._batch.items.append((value, attachment_payloads))
            self._batch.typing = False
            self._schedule_flush_locked()
            state = self._batch_state_locked()
        self._publish_state(state)
        return state

    def schedule_turn(
        self,
        text: str,
        *,
        source: str,
        attachments: list[dict[str, Any]] | None = None,
        ttl_sec: float | None = None,
        dedupe_key: str | None = None,
    ) -> bool:
        """Queue a host-initiated turn; False when it is dropped on arrival.

        It is delivered once nothing else runs or waits, highest priority first
        (see :mod:`core.messaging.turn_schedule`). ``ttl_sec`` overrides the
        source's lifetime; a later turn with the same ``dedupe_key`` replaces a
        waiting one. Optional chatter is dropped under do-not-disturb, idle or not.
        """
        normalized = schedule.normalize_source(source)
        if normalized == USER_INPUT_SOURCE:
            self.submit(text, attachments=attachments)
            return True
        value, payloads = str(text or ""), list(attachments or [])
        with self._lock:
            if self._closed or not (value or payloads):
                return False
            added = self._agenda.add(
                value, source=normalized, attachments=payloads, ttl_sec=ttl_sec, dedupe_key=dedupe_key
            )
            if added:
                self._dispatch_pending_locked()
            return added

    def poll(self) -> None:
        """Deliver a waiting scheduled turn if the pipeline has become idle."""
        with self._lock:
            self._dispatch_pending_locked()

    def admit_dequeued(
        self,
        *,
        source: str = USER_INPUT_SOURCE,
        expires_at: float | None = None,
        ticket_id: int | None = None,
    ) -> bool:
        """Second checkpoint: the input worker took a turn off the queue for the model.

        A turn that expired in the queue, or chatter that met do-not-disturb, is dropped. A
        scheduled turn presents its ``ticket_id`` and is checked again as a whole (see
        :meth:`TurnAgenda.claim`): it may also have been revoked, or yield to user input.
        Nothing runs once the session closed, user input left in the queue included.
        """
        with self._lock:
            self._awaiting_pickup = False
            if self._closed:
                log_dropped_turn("closed", source)
                return False
            return self._agenda.claim(source, expires_at, ticket_id)

    def admit_presentation(self, turn: TurnHandle, *, reply_line: bool = True) -> bool:
        """Third checkpoint, right before the turn's first bubble, subtitle, expression or voice.

        Optional chatter that expired or met do-not-disturb while its reply and voice were
        prepared is discarded whole; task turns ask ``first_output_gate``, user turns pass. Stage
        directions and notices (``reply_line=False``) are checked without counting
        as the first output, so the turn's first real line is still checked.
        """
        with self._lock:
            if self._agenda.admit_first_output(turn, current=self._current_turn, mark=reply_line):
                return True
        self._stop(turn, observe=False, discard=True)
        return False

    def set_quiet(self, until_monotonic: float | None) -> None:
        """Start, extend or end do-not-disturb (``until_monotonic`` on this service's clock).

        Starting it drops waiting optional chatter for good and stops the current
        one if it has shown nothing yet. User input and task turns are unaffected.
        """
        with self._lock:
            current = self._current_turn
            stop = self._agenda.set_quiet(until_monotonic) and self._active.is_set()
            stop = stop and self._agenda.stops_for_quiet(current)
        if stop:
            self._stop(current, observe=False, discard=True)

    def set_quiet_for(self, seconds: float | None) -> None:
        """Do-not-disturb for ``seconds`` from now; None or a non-positive span ends it."""
        self.set_quiet(self._agenda.quiet_deadline(seconds))

    def quiet_remaining(self) -> float:
        with self._lock:
            return self._agenda.quiet_remaining()

    def input_changed(self, *, has_text: bool, composing: bool = False) -> BatchState:
        """Update input activity without exposing UI details to the service."""
        if not self.options.batch_enabled:
            return self.batch_state()
        with self._lock:
            self._batch.typing = bool(has_text or composing) and bool(self._batch)
            if has_text or composing:
                self._batch.cancel_timer()
            elif self._batch:
                self._schedule_flush_locked()
            state = self._batch_state_locked()
        self._publish_state(state)
        return state

    def flush(self) -> BatchState:
        """Deliver all buffered messages as one user turn."""
        return self._flush(expected_revision=None)

    def _flush(self, *, expected_revision: int | None) -> BatchState:
        with self._lock:
            if self._closed or (
                expected_revision is not None and expected_revision != self._batch.revision
            ):
                return self._batch_state_locked()
            self._batch.cancel_timer()
            self._batch.typing = False
            combined, combined_attachments = self._batch.take(self.options.batch_separator)
            # Serialize delivery with cancellation. A history boundary can then
            # invalidate the timer and clear a just-delivered queue item before
            # mutating the active branch.
            if combined or combined_attachments:
                self._deliver(combined, combined_attachments)
            self._dispatch_pending_locked()
            state = self._batch_state_locked()
        self._publish_state(state)
        return state

    def cancel_pending_batch(self) -> BatchState:
        """Discard buffered and delivered-but-not-consumed batch input."""
        with self._lock:
            self._batch.cancel_timer()
            self._batch.items.clear()
            self._agenda.clear()
            self._batch.typing = False
            if self._clear_buffered_delivery is not None:
                try:
                    self._clear_buffered_delivery()
                    self._awaiting_pickup = False
                except Exception:
                    logger.debug("chat turn buffered-delivery cleanup failed", exc_info=True)
            state = self._batch_state_locked()
        self._publish_state(state)
        return state

    def update_options(self, options: ChatTurnOptions) -> BatchState:
        """Apply a new admission policy without replacing the service.

        Disabling batching flushes already accepted fragments immediately so a
        settings change cannot strand user input.  Updating the timeout while a
        batch is pending reschedules it from the time of the change.
        """
        combined = ""
        combined_attachments: list[dict[str, Any]] = []
        with self._lock:
            previous = self.options
            self.options = options
            if previous.batch_enabled and not options.batch_enabled:
                self._batch.cancel_timer()
                self._batch.typing = False
                combined, combined_attachments = self._batch.take(previous.batch_separator)
            elif options.batch_enabled and self._batch and not self._batch.typing:
                self._schedule_flush_locked()
            if combined or combined_attachments:
                self._deliver(combined, combined_attachments)
            if not self._batch:
                self._dispatch_pending_locked()
            state = self._batch_state_locked()
        self._publish_state(state)
        return state

    def batch_state(self) -> BatchState:
        with self._lock:
            return self._batch_state_locked()

    def begin_turn(
        self,
        *,
        source: str = USER_INPUT_SOURCE,
        expires_at: float | None = None,
    ) -> TurnHandle:
        """Create and activate a cancellation identity for a worker turn.

        A previous turn that has not gone idle ends as superseded.
        """
        with self._lock:
            self._awaiting_pickup = False
            self._turn_counter += 1
            handle = TurnHandle(
                self._turn_counter,
                threading.Event(),
                threading.Event(),
                source=schedule.normalize_source(source),
                expires_at=expires_at,
            )
            self._current_turn = handle
            self._active.set()
            notices = self._lifecycle.begin(handle)
        self._lifecycle.publish(notices)
        return handle

    def add_turn_listener(
        self, *, on_begin: BeginListener | None = None, on_end: EndListener | None = None
    ) -> Callable[[], None]:
        """Hear every turn begin and end (once, with its outcome); returns a remover.

        Listeners run on the thread that began or ended the turn, outside the service lock.
        """
        return self._lifecycle.add_listener(on_begin=on_begin, on_end=on_end)

    def note_outcome(self, turn: TurnHandle, outcome: TurnOutcome) -> None:
        """Record that ``turn`` will end silent, failed or rejected once it goes idle."""
        self._lifecycle.note(turn, outcome)

    def turn_outcome(self, turn_id: int) -> TurnOutcome | None:
        """How a recently ended turn ended; None while it is open or long forgotten."""
        return self._lifecycle.outcome_of(turn_id)

    def invalidate_output(self) -> int:
        """Revert, reroll or clear: output still being made for earlier turns must not appear."""
        return self.epoch.advance()

    def current_turn(self) -> TurnHandle:
        with self._lock:
            return self._current_turn

    def mark_generation_complete(self, turn: TurnHandle) -> None:
        """Record that the LLM stage is no longer producing downstream work."""
        turn.generation_complete.set()

    def mark_idle(self, turn: TurnHandle | None = None) -> bool:
        """Mark the pipeline idle unless a newer turn has already started.

        A scheduled turn that was waiting for the pipeline is delivered next.
        """
        return self._mark_idle(turn, dispatch=True)

    def _mark_idle(
        self, turn: TurnHandle | None, *, dispatch: bool, outcome: TurnOutcome | None = None
    ) -> bool:
        with self._lock:
            candidate = turn or self._current_turn
            if candidate.id != self._current_turn.id:
                return False
            if not candidate.is_cancelled() and not candidate.generation_complete.is_set():
                return False
            was_active = self._active.is_set()
            self._active.clear()
            notices = self._lifecycle.end(candidate, outcome)
            if dispatch:
                self._dispatch_pending_locked()
        self._lifecycle.publish(notices)
        return was_active

    def is_active(self) -> bool:
        return self._active.is_set() or self._probe(self._has_pending_work)

    def interrupt(self) -> None:
        """Cancel the current turn and clear all downstream work."""
        self._stop(None, observe=True)

    def _stop(
        self, expected: TurnHandle | None, *, observe: bool, discard: bool = False, dispatch: bool = True
    ) -> None:
        """Cancel the current turn (only if it is ``expected``) and clear downstream work.

        ``discard``: the scheduler dropped it before it showed anything. ``observe``:
        a user-facing interrupt, reported to the latency observer.
        """
        started = time.monotonic()
        with self._lock:
            turn = self._current_turn
            if expected is not None and expected.id != turn.id:
                return
            if discard:
                turn.discarded.set()
            turn.cancelled.set()

        self._call_each("interrupt", self._cancel_current, *self._clear_pending, self._stop_playback, self._hide_status)
        outcome = TurnOutcome.EXPIRED if discard else TurnOutcome.INTERRUPTED
        self._mark_idle(turn, dispatch=dispatch, outcome=outcome)
        observer = self._on_interrupted if observe else None
        if observer is not None:
            try:
                observer(turn, time.monotonic() - started)
            except Exception:
                logger.debug("chat turn interrupt observer failed", exc_info=True)

    def close(self) -> None:
        """Stop pending timers, reject future scheduling and end the open turn as closed.

        The current turn is cancelled and its generation stopped; input still queued is dropped.
        Playback stops with the workers, which then settle what was heard (``PlaybackSettlement``).
        """
        with self._lock:
            self._closed = True
            self._current_turn.cancelled.set()
            self._batch.cancel_timer()
            self._agenda.clear()
            self.epoch.advance()
            notices = self._lifecycle.end_open(TurnOutcome.CLOSED)
        self._lifecycle.publish(notices)
        self._call_each("close", self._clear_buffered_delivery, self._cancel_current)

    @staticmethod
    def _call_each(purpose: str, *callbacks: Callable[[], None] | None) -> None:
        for callback in filter(None, callbacks):
            try:
                callback()
            except Exception:
                logger.debug("chat turn %s callback failed", purpose, exc_info=True)

    def _deliver(self, text: str, attachments: list[dict[str, Any]]) -> None:
        with self._lock:
            self._awaiting_pickup = True
        if attachments:
            self._sink(text, attachments=attachments)
        else:
            self._sink(text)

    def _dispatch_pending_locked(self) -> None:
        """Deliver the next scheduled turn if nothing else is running or waiting."""
        if self._closed or self._batch or not self._agenda.has_pending() or self._busy_locked():
            return
        ticket = self._agenda.take_next()
        if ticket is None:
            return
        turn = ticket.turn
        extra = {k: v for k, v in (("expires_at", turn.expires_at), ("turn_key", turn.dedupe_key)) if v is not None}
        self._awaiting_pickup = True
        self._sink(turn.text, attachments=list(turn.attachments), source=turn.source, ticket_id=ticket.id, **extra)

    def _busy_locked(self) -> bool:
        if self._active.is_set() or self._probe(self._has_pending_work):
            return True
        # The input probe is authoritative when wired; the pickup flag stands in without it.
        if self._has_queued_input is not None:
            return self._probe(self._has_queued_input)
        return self._awaiting_pickup

    @staticmethod
    def _probe(check: Callable[[], bool] | None) -> bool:
        if check is None:
            return False
        try:
            return bool(check())
        except Exception:
            logger.debug("chat turn pipeline probe failed", exc_info=True)
            return False

    def _publish_state(self, state: BatchState) -> None:
        callback = self._on_state_change
        if callback is None:
            return
        try:
            callback(state)
        except Exception:
            logger.debug("chat turn state callback failed", exc_info=True)

    def _schedule_flush_locked(self) -> None:
        self._batch.schedule_flush(self.options.batch_idle_seconds, self._flush)

    def _batch_state_locked(self) -> BatchState:
        return self._batch.state(enabled=self.options.batch_enabled)


__all__ = ["BatchState", "ChatTurnOptions", "ChatTurnService", "TurnHandle"]
