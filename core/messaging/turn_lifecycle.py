"""Every chat turn that begins ends exactly once, with one terminal outcome, and listeners hear it.

At most one turn is open per chat session: beginning a turn ends a previous one that has not
gone idle as :attr:`TurnOutcome.SUPERSEDED`. Whatever a turn holds (an ASR pause, a busy
indicator, later the playback ledger's open segments) is released from the end notice, so a
turn that is discarded, interrupted or closed releases it just like one that completed.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable, Iterable
from enum import Enum
import logging
import threading
from typing import Any

logger = logging.getLogger(__name__)

RECENT_OUTCOMES = 64
"""How many ended turns :meth:`TurnLifecycle.outcome_of` still remembers."""


class TurnOutcome(str, Enum):
    COMPLETED = "completed"
    """Generated and presented to the end."""
    SILENT = "silent"
    """Optional chatter that decided there was nothing worth saying."""
    FAILED = "failed"
    """The model call failed or returned nothing usable."""
    REJECTED = "rejected"
    """A capability refused it after it was taken off the input queue."""
    EXPIRED = "expired"
    """The scheduler discarded it before its first output (lifetime or do-not-disturb)."""
    INTERRUPTED = "interrupted"
    """Stopped by the user or the host."""
    SUPERSEDED = "superseded"
    """A newer turn began before this one went idle; its remaining output may still play."""
    CLOSED = "closed"
    """The chat session closed."""


CANCELLED_OUTCOMES = frozenset({TurnOutcome.EXPIRED, TurnOutcome.INTERRUPTED, TurnOutcome.CLOSED})
"""Outcomes after which none of the turn's remaining output may appear."""

BeginListener = Callable[[Any], None]
EndListener = Callable[[Any, TurnOutcome], None]
Notice = Callable[[], None]


class TurnLifecycle:
    """The open turn, its pending outcome and the listeners; thread-safe.

    :meth:`begin` and :meth:`end` only record and return the notices to send; the caller sends
    them with :meth:`publish` after releasing its own lock, so a listener may call back into it.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._open: Any = None
        self._pending: TurnOutcome | None = None
        self._recent: OrderedDict[int, TurnOutcome] = OrderedDict()
        self._on_begin: list[BeginListener] = []
        self._on_end: list[EndListener] = []

    def add_listener(
        self, *, on_begin: BeginListener | None = None, on_end: EndListener | None = None
    ) -> Callable[[], None]:
        """Hear turns begin and end; returns a function that removes these listeners."""
        with self._lock:
            if on_begin is not None:
                self._on_begin.append(on_begin)
            if on_end is not None:
                self._on_end.append(on_end)

        def remove() -> None:
            with self._lock:
                if on_begin is not None and on_begin in self._on_begin:
                    self._on_begin.remove(on_begin)
                if on_end is not None and on_end in self._on_end:
                    self._on_end.remove(on_end)

        return remove

    def open_turn(self) -> Any:
        with self._lock:
            return self._open

    def outcome_of(self, turn_id: int) -> TurnOutcome | None:
        """How a recently ended turn ended; None while it is open or long forgotten."""
        with self._lock:
            return self._recent.get(int(turn_id))

    def begin(self, turn: Any) -> tuple[Notice, ...]:
        with self._lock:
            notices = list(self._end_locked(self._open, TurnOutcome.SUPERSEDED))
            self._open = turn
            self._pending = None
            notices.extend(self._bind(listener, turn) for listener in self._on_begin)
        return tuple(notices)

    def note(self, turn: Any, outcome: TurnOutcome) -> None:
        """Record how the open ``turn`` will end once it goes idle (silent, failed, rejected)."""
        with self._lock:
            if turn is not None and turn is self._open:
                self._pending = TurnOutcome(outcome)

    def end(self, turn: Any, outcome: TurnOutcome | None = None) -> tuple[Notice, ...]:
        """End ``turn`` if it is the open one: ``outcome``, else the noted one, else completed."""
        with self._lock:
            if turn is None or turn is not self._open:
                return ()
            return self._end_locked(turn, outcome or self._pending or TurnOutcome.COMPLETED)

    def end_open(self, outcome: TurnOutcome) -> tuple[Notice, ...]:
        with self._lock:
            return self._end_locked(self._open, outcome)

    @staticmethod
    def publish(notices: Iterable[Notice]) -> None:
        for notice in notices:
            try:
                notice()
            except Exception:
                logger.exception("chat turn lifecycle listener failed", extra={"event": "chat.turn.listener_failed"})

    def _end_locked(self, turn: Any, outcome: TurnOutcome) -> tuple[Notice, ...]:
        if turn is None:
            return ()
        self._open = None
        self._pending = None
        self._recent[int(turn.id)] = outcome
        while len(self._recent) > RECENT_OUTCOMES:
            self._recent.popitem(last=False)
        logger.info(
            "Chat turn ended",
            extra={"event": "chat.turn.ended", "turn": int(turn.id), "outcome": outcome.value},
        )
        return tuple(self._bind(listener, turn, outcome) for listener in self._on_end)

    @staticmethod
    def _bind(listener: Callable[..., None], *args: Any) -> Notice:
        return lambda: listener(*args)


__all__ = ["CANCELLED_OUTCOMES", "RECENT_OUTCOMES", "TurnLifecycle", "TurnOutcome"]
