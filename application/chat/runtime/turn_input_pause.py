"""Pause continuous speech recognition per chat turn, and listen again when that turn ends.

Each pause is an :class:`AsrPauseHold` that names the turn it belongs to: the input the user
just submitted (adopted by the turn it starts), a proactive turn's admission, or a voice that
started playing. Releasing a hold twice is harmless, and the turn's end releases every hold it
still has, whatever the outcome: completed, silent, failed, rejected, expired, interrupted,
superseded or closed. Recognition resumes only when no hold is left, so an older turn ending
never resumes the microphone a newer turn still needs paused.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import logging
import threading
from typing import Any

logger = logging.getLogger(__name__)

INPUT_HOLD = "input"
"""Text or speech was submitted; the turn it starts takes the hold over."""
ADMISSION_HOLD = "admission"
"""A proactive turn (a screen comment) was admitted for the model."""
PLAYBACK_HOLD = "playback"
"""A voice started playing."""


@dataclass(frozen=True)
class AsrPauseHold:
    """One reason to keep recognition paused; ``turn_id`` None until a turn owns it."""

    reason: str
    turn_id: int | None = None


class AsrTurnPause:
    """The holds on one session's recognizer (``pause_for_turn`` / ``reply_finished``)."""

    def __init__(self, asr: Any) -> None:
        self._asr = asr
        self._lock = threading.Lock()
        self._holds: set[AsrPauseHold] = set()
        self._open_turn: int | None = None

    def attach(self, turn_service: Any) -> Callable[[], None]:
        """Follow the turns of ``turn_service``; returns a function that stops following."""
        add = getattr(turn_service, "add_turn_listener", None)
        if not callable(add):
            return lambda: None
        return add(on_begin=self.turn_began, on_end=self.turn_ended)

    def holds(self) -> frozenset[AsrPauseHold]:
        with self._lock:
            return frozenset(self._holds)

    def hold_input(self) -> AsrPauseHold:
        """The user submitted text or speech: stay paused until the turn it starts ends."""
        return self._hold(AsrPauseHold(INPUT_HOLD))

    def hold_for_turn(self, turn_id: int | None = None, *, reason: str = ADMISSION_HOLD) -> AsrPauseHold:
        """Pause for ``turn_id``; the open turn owns the hold when the id is missing or has ended."""
        with self._lock:
            owner = turn_id if turn_id is not None and turn_id == self._open_turn else self._open_turn
        return self._hold(AsrPauseHold(reason, owner))

    def hold_for_playback(self) -> AsrPauseHold:
        """A voice started playing: the open turn owns the hold (a leftover voice of a superseded
        turn plays inside the newer one); outside any turn it lasts until the next reply finishes."""
        return self.hold_for_turn(None, reason=PLAYBACK_HOLD)

    def release(self, hold: AsrPauseHold) -> None:
        with self._lock:
            if hold not in self._holds:
                return
            self._holds.discard(hold)
            resume = not self._holds
        if resume:
            self._resume()

    def drop_input(self) -> None:
        """Submitted input will not start a turn (batch discarded, history cleared or reverted)."""
        self._release_where(lambda hold: hold.turn_id is None and hold.reason == INPUT_HOLD)

    def reply_finished(self) -> None:
        """A reply finished (also outside the turn service: Novel Theater, history replay).

        Releases the holds no turn owns, except submitted input, and resumes if none is left.
        """
        self._release_where(lambda hold: hold.turn_id is None and hold.reason != INPUT_HOLD, always_resume=True)

    def turn_began(self, turn: Any) -> None:
        turn_id = int(turn.id)
        with self._lock:
            self._open_turn = turn_id
            self._holds = {
                AsrPauseHold(hold.reason, turn_id) if hold.turn_id is None else hold for hold in self._holds
            }

    def turn_ended(self, turn: Any, _outcome: Any = None) -> None:
        turn_id = int(turn.id)
        with self._lock:
            if self._open_turn == turn_id:
                self._open_turn = None
        self._release_where(lambda hold: hold.turn_id == turn_id, always_resume=True)

    def _hold(self, hold: AsrPauseHold) -> AsrPauseHold:
        with self._lock:
            self._holds.add(hold)
        try:
            self._asr.pause_for_turn()
        except Exception:
            logger.exception("ASR pause failed", extra={"event": "asr.turn_pause.failed"})
        return hold

    def _release_where(self, matches: Callable[[AsrPauseHold], bool], *, always_resume: bool = False) -> None:
        with self._lock:
            released = {hold for hold in self._holds if matches(hold)}
            self._holds -= released
            resume = not self._holds and (bool(released) or always_resume)
        if resume:
            self._resume()

    def _resume(self) -> None:
        try:
            self._asr.reply_finished()
        except Exception:
            logger.exception("ASR resume failed", extra={"event": "asr.turn_resume.failed"})


__all__ = [
    "ADMISSION_HOLD",
    "AsrPauseHold",
    "AsrTurnPause",
    "INPUT_HOLD",
    "PLAYBACK_HOLD",
]
