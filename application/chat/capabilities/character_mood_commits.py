"""Settled mood changes on their way to the session database: in turn order, done only once written.

A turn's playback settlement decides which mood changes it made (``CharacterStateKeeper``); this
queue writes them. Each change is folded into the character's stored state at write time (so a
change that waited behind a failed write still builds on the one before it) and is done only when
the write succeeded:

* a database error keeps the turn's changes, and every later turn's behind them, for the next try
  (the next turn's admission, the next settlement, shutdown); after a few failed tries the oldest
  is given up so it cannot hold the others back forever;
* a turn whose reply row is gone (reverted, rerolled, cleared) is dropped: it will never count;
* a character that already has a state from a later turn keeps it (the store skips that one).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
import threading

from core.chat_history.character_state import (
    HALF_LIFE_MS,
    CharacterState,
    MoodSource,
    MoodSuggestion,
    decayed,
    merged,
)
from core.chat_history.character_state_store import CharacterStatePort, StateWrite
from sdk.logging import get_logger

logger = get_logger(__name__)

MAX_ATTEMPTS = 5
"""Failed writes before the oldest waiting turn is given up."""
MAX_WAITING = 32
"""Turns kept waiting for the database at most; the oldest goes first beyond that."""


@dataclass(frozen=True, slots=True)
class MoodChange:
    """One character's mood suggestion that a heard line made, and the segment it came from."""

    character_id: str
    character_name: str
    suggestion: MoodSuggestion
    at_ms: int
    source: MoodSource


@dataclass(slots=True)
class SettledMood:
    """The mood changes of one settled turn, pinned to the branch and reply row it was admitted on."""

    history_turn_id: str
    branch_id: str
    turn_seq: int
    changes: tuple[MoodChange, ...]
    attempts: int = 0


class _StoreUnavailable(RuntimeError):
    """The session database cannot be opened right now."""


class MoodCommits:
    """Thread-safe ordered writer of :class:`SettledMood` items."""

    def __init__(
        self,
        store: Callable[[], CharacterStatePort | None],
        *,
        half_life_ms: int = HALF_LIFE_MS,
        max_attempts: int = MAX_ATTEMPTS,
        max_waiting: int = MAX_WAITING,
    ) -> None:
        self._store = store
        self._half_life_ms = int(half_life_ms)
        self._max_attempts = max(1, int(max_attempts))
        self._max_waiting = max(1, int(max_waiting))
        self._lock = threading.RLock()
        self._waiting: list[SettledMood] = []

    @property
    def waiting(self) -> int:
        """How many settled turns still wait to be written."""
        with self._lock:
            return len(self._waiting)

    def add(self, item: SettledMood) -> None:
        """Queue ``item`` in turn order; a turn already waiting is not queued twice."""
        with self._lock:
            if any(waiting.history_turn_id == item.history_turn_id for waiting in self._waiting):
                return
            self._waiting.append(item)
            self._waiting.sort(key=lambda waiting: waiting.turn_seq)
            while len(self._waiting) > self._max_waiting:
                dropped = self._waiting.pop(0)
                logger.warning(
                    "Character state change dropped: too many turns waiting for the database",
                    extra={"event": "character_state.write_dropped", "turn_seq": dropped.turn_seq},
                )

    def flush(self) -> tuple[CharacterState, ...]:
        """Write the waiting turns, oldest first, until one fails; return the states written."""
        written: list[CharacterState] = []
        with self._lock:
            while self._waiting:
                item = self._waiting[0]
                try:
                    result = self._write(item)
                except Exception:  # noqa: BLE001 - the database may be busy or away; try again later
                    item.attempts += 1
                    if item.attempts < self._max_attempts:
                        logger.warning(
                            "Character state not saved yet; it is tried again",
                            exc_info=True,
                            extra={"event": "character_state.write_failed", "attempts": item.attempts},
                        )
                        break
                    self._waiting.pop(0)
                    logger.error(
                        "Character state change given up after repeated failures",
                        exc_info=True,
                        extra={"event": "character_state.write_dropped", "turn_seq": item.turn_seq},
                    )
                    continue
                self._waiting.pop(0)
                written.extend(result.written)
                self._log(item, result)
        return tuple(written)

    def _write(self, item: SettledMood) -> StateWrite:
        store = self._store()
        if store is None:
            raise _StoreUnavailable("session database unavailable")
        stored = store.read_states(item.branch_id)
        states: list[CharacterState] = []
        for change in item.changes:
            base = stored.get(change.character_id) or CharacterState(change.character_id, change.character_name)
            base = decayed(base, now_ms=change.at_ms, half_life_ms=self._half_life_ms)
            moved = merged(base, change.suggestion, now_ms=change.at_ms)
            states.append(
                replace(moved, character_name=change.character_name or base.character_name, source=change.source)
            )
        return store.write_states(states, branch_id=item.branch_id, turn_seq=item.turn_seq)

    @staticmethod
    def _log(item: SettledMood, result: StateWrite) -> None:
        if result.anchor <= 0:
            logger.info(
                "Character state change dropped: its turn is no longer in the history",
                extra={"event": "character_state.turn_gone", "turn_seq": item.turn_seq},
            )
            return
        if result.stale:
            logger.info(
                "Character state change skipped: a later turn already set the state",
                extra={"event": "character_state.stale_skipped", "characters": len(result.stale)},
            )
        if result.written:
            logger.info(
                "Character state updated",
                extra={
                    "event": "character_state.committed",
                    "characters": len(result.written),
                    "revision": max(state.revision for state in result.written),
                },
            )


__all__ = ["MAX_ATTEMPTS", "MAX_WAITING", "MoodChange", "MoodCommits", "SettledMood"]
