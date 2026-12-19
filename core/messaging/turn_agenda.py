"""Waiting host-initiated turns, their claim tickets and the do-not-disturb window of one session.

A scheduled turn handed to the input queue keeps a revocable :class:`InputTicket` until the input
worker claims it. The claim checks again, at once, everything that may have changed while it
waited in the queue: its lifetime, do-not-disturb (also a window that opened and closed meanwhile),
a higher-priority turn now waiting, and user input that arrived after it was handed over.

Consecutive user inputs keep their order, one turn each, as before (merging them stays the opt-in
batch mode; none replaces another). Scheduled turns yield to them: optional chatter that user input
overtook is dropped, while task reports and questions go back to the agenda and wait for the next
idle pipeline.

Right before a task report or question shows its first line, an optional host gate
(:class:`FirstOutputGate`) is asked once: its owner may refuse a turn that went stale meanwhile
(its question was answered, its context reverted, do-not-disturb began) and claim the rest.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
import logging
import time
from typing import Any, Protocol

from core.messaging import turn_schedule as schedule
from core.messaging.turn_schedule import PendingTurn
from sdk.messages import USER_INPUT_SOURCE

logger = logging.getLogger(__name__)


def log_dropped_turn(checkpoint: str, source: object = "", *, count: int = 1) -> None:
    """One log line per drop; ``checkpoint`` is submit, queue, quiet, dequeue, revoked,
    superseded, presentation or closed."""
    logger.info(
        "Scheduled chat turn dropped",
        extra={
            "event": "chat.turn.dropped",
            "checkpoint": checkpoint,
            "source": str(source or ""),
            "count": int(count),
        },
    )


class FirstOutputGate(Protocol):
    """Asked once per task turn before its first output; False discards the turn unseen.

    ``quiet`` tells whether do-not-disturb is on; ``claim`` is False for a stage direction or
    notice, which is checked without counting as the first line. Called under the turn
    service's lock: it must not block or call back into the service.
    """

    def __call__(self, turn: Any, *, quiet: bool, claim: bool) -> bool: ...


ChatterGate = Callable[[object], bool]
"""Asked with the source whenever optional chatter is checked; False drops it, as do-not-disturb
would. Called under the turn service's lock: it must answer at once."""


@dataclass(frozen=True)
class InputTicket:
    """A scheduled turn in the input queue, with what the claim compares against."""

    id: int
    turn: PendingTurn
    quiet_generation: int
    user_inputs: int


class TurnAgenda:
    """Pending scheduled turns, their tickets, the do-not-disturb deadline and the checkpoints.

    Not thread-safe by itself: :class:`core.messaging.chat_turn_service.ChatTurnService`
    calls it under its lock. Times come from ``clock`` (monotonic seconds), so
    tests can move time by hand.
    """

    def __init__(
        self,
        clock: Callable[[], float] = time.monotonic,
        first_output_gate: FirstOutputGate | None = None,
        chatter_gate: ChatterGate | None = None,
    ) -> None:
        self.clock = clock
        self._first_output_gate = first_output_gate
        self._chatter_gate = chatter_gate
        self._pending: list[PendingTurn] = []
        self._quiet_until: float | None = None
        self._quiet_generation = 0  # moves on each time do-not-disturb starts or is extended
        self._user_inputs = 0
        self._tickets: dict[int, InputTicket] = {}
        self._ticket_counter = 0

    def has_pending(self) -> bool:
        return bool(self._pending)

    def pending(self) -> tuple[PendingTurn, ...]:
        return tuple(self._pending)

    def admits(self, source: object, expires_at: float | None) -> bool:
        return schedule.admits(
            source, expires_at, now=self.clock(), quiet_until=self._quiet_until
        ) and self._good_moment(source)

    def _good_moment(self, source: object) -> bool:
        if self._chatter_gate is None or not schedule.is_quiet_sensitive(source):
            return True
        try:
            return bool(self._chatter_gate(schedule.normalize_source(source)))
        except Exception:
            logger.warning("Chatter gate failed; the turn is admitted", exc_info=True)
            return True

    def add(
        self,
        text: str,
        *,
        source: str,
        attachments: Sequence[Mapping[str, Any]] = (),
        ttl_sec: float | None = None,
        dedupe_key: str | None = None,
    ) -> bool:
        """Queue a turn; False when do-not-disturb, the chatter gate or a spent lifetime drops it."""
        now = self.clock()
        turn = PendingTurn(
            text=text,
            attachments=tuple(attachments),
            source=source,
            created_at=now,
            expires_at=schedule.expiry_for(source, now=now, ttl_sec=ttl_sec),
            dedupe_key=dedupe_key or None,
        )
        if not self.admits(turn.source, turn.expires_at):
            log_dropped_turn("submit", source)
            return False
        self._pending = schedule.enqueue(self._pending, turn)
        return True

    def take_next(self) -> InputTicket | None:
        """Pop the turn to deliver now, with its claim ticket; stale ones are forgotten meanwhile."""
        waiting = len(self._pending)
        turn, self._pending = schedule.take_next(
            self._pending, now=self.clock(), quiet_until=self._quiet_until
        )
        dropped = waiting - len(self._pending) - (turn is not None)
        if dropped:
            log_dropped_turn("queue", count=dropped)
        if turn is None:
            return None
        self._ticket_counter += 1
        ticket = InputTicket(self._ticket_counter, turn, self._quiet_generation, self._user_inputs)
        self._tickets[ticket.id] = ticket
        return ticket

    def note_user_input(self) -> None:
        """The user submitted input: scheduled turns handed over before it now yield to it."""
        self._user_inputs += 1

    def claim(self, source: object, expires_at: float | None, ticket_id: int | None) -> bool:
        """Second checkpoint, when the input worker takes a turn off the queue: may it run now?

        Input without a ticket (user input, plugins writing to the queue themselves) gets the
        lifetime and do-not-disturb check only. A revoked ticket (the queue was cleared or the
        session closed meanwhile) never runs.
        """
        if ticket_id is None:
            if self.admits(source, expires_at):
                return True
            log_dropped_turn("dequeue", source)
            return False
        ticket = self._tickets.pop(ticket_id, None)
        if ticket is None:
            log_dropped_turn("revoked", source)
            return False
        turn = ticket.turn
        chatter = schedule.is_quiet_sensitive(turn.source)
        if not self.admits(turn.source, turn.expires_at):
            log_dropped_turn("dequeue", turn.source)
            return False
        if chatter and ticket.quiet_generation != self._quiet_generation:
            log_dropped_turn("quiet", turn.source)  # do-not-disturb began after it was handed over
            return False
        overtaken = ticket.user_inputs != self._user_inputs
        outranked = self._outranked(turn)
        if not (overtaken or outranked):
            return True
        if chatter and overtaken:
            log_dropped_turn("superseded", turn.source)
            return False
        self._requeue(turn)
        return False

    def clear(self) -> None:
        """Forget waiting turns and revoke the tickets of those already handed over."""
        self._pending.clear()
        self._tickets.clear()

    def _outranked(self, turn: PendingTurn) -> bool:
        best = schedule.select_next(self._pending, now=self.clock(), quiet_until=self._quiet_until)
        return best is not None and best.priority > turn.priority

    def _requeue(self, turn: PendingTurn) -> None:
        """Back to the agenda in arrival order, unless a newer turn with its dedupe key waits."""
        if turn.dedupe_key is not None and any(item.dedupe_key == turn.dedupe_key for item in self._pending):
            log_dropped_turn("superseded", turn.source)
            return
        position = sum(1 for item in self._pending if item.created_at <= turn.created_at)
        self._pending.insert(position, turn)
        logger.info(
            "Scheduled chat turn yields and waits again",
            extra={"event": "chat.turn.requeued", "source": turn.source},
        )

    def set_quiet(self, until: float | None) -> bool:
        """Set the do-not-disturb deadline; True when it is active, after dropping waiting chatter."""
        now = self.clock()
        self._quiet_until = until if until is not None and until > now else None
        if self._quiet_until is None:
            return False
        self._quiet_generation += 1
        waiting = len(self._pending)
        self._pending = schedule.drop_unadmitted(
            self._pending, now=now, quiet_until=self._quiet_until
        )
        if waiting > len(self._pending):
            log_dropped_turn("quiet", count=waiting - len(self._pending))
        return True

    def admit_first_output(self, turn: Any, *, current: Any, mark: bool = True) -> bool:
        """Third checkpoint: may ``turn`` show its first output now? Marks it ``presented`` if so.

        Optional chatter is checked here, once: after its first output it plays to the end. A task
        turn asks the first-output gate instead (also once); user turns always pass.
        ``mark=False`` (a stage direction or notice) checks without marking.
        """
        source = getattr(turn, "source", USER_INPUT_SOURCE)
        presented = getattr(turn, "presented", None)
        if presented is None or presented.is_set():
            return True
        if not schedule.is_quiet_sensitive(source):
            return self._ask_gate(turn, source, presented, mark)
        live = turn.id == current.id and not turn.is_cancelled()
        if live and self.admits(source, getattr(turn, "expires_at", None)):
            if mark:
                presented.set()
            return True
        log_dropped_turn("presentation", source)
        return False

    def _ask_gate(self, turn: Any, source: object, presented: Any, mark: bool) -> bool:
        gate = self._first_output_gate
        if gate is None or schedule.normalize_source(source) == USER_INPUT_SOURCE:
            return True
        quiet = schedule.quiet_active(self._quiet_until, now=self.clock())
        try:
            allowed = bool(gate(turn, quiet=quiet, claim=mark))
        except Exception:
            logger.warning("First-output gate failed; the turn is shown", exc_info=True)
            allowed = True
        if not allowed:
            log_dropped_turn("presentation", source)
            return False
        if mark:
            presented.set()
        return True

    @staticmethod
    def stops_for_quiet(turn: Any) -> bool:
        """Is ``turn`` optional chatter in progress that has shown nothing yet?"""
        source = getattr(turn, "source", USER_INPUT_SOURCE)
        presented = getattr(turn, "presented", None)
        if turn.is_cancelled() or not schedule.is_quiet_sensitive(source):
            return False
        if presented is not None and presented.is_set():
            return False
        log_dropped_turn("quiet", source)
        return True

    def quiet_deadline(self, seconds: float | None) -> float | None:
        """The deadline ``seconds`` from now; None (end it) for a missing or non-positive span."""
        return None if seconds is None or seconds <= 0 else self.clock() + float(seconds)

    def quiet_remaining(self) -> float:
        until = self._quiet_until
        return 0.0 if until is None else max(0.0, until - self.clock())


__all__ = ["ChatterGate", "FirstOutputGate", "InputTicket", "TurnAgenda", "log_dropped_turn"]
