"""The marks of each voice playback attempt, kept by its ``playbackId``.

An attempt is bound to the segment being presented when its play request is sent
(:mod:`application.runtime.turn_latency_scope`), so its start, its stop and the receipt that
confirms the stop are attributed to that segment and that attempt only. A receipt reaches this
book only after the playback controller accepted it; a late receipt updates the attempt it names
and nothing else, and only the first terminal receipt after a stop request confirms that stop.

Pure bookkeeping under the caller's lock: no clock, no logging.
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass

from .turn_latency_scope import TimingIdentity

RECENT_ATTEMPTS = 64
"""Attempts remembered for late receipts (the playback controller remembers as many ended ones)."""

TERMINAL_RECEIPTS = frozenset({"finished", "interrupted", "failed"})
"""Receipt states that say the voice is no longer playing."""


@dataclass(slots=True)
class PlaybackAttempt:
    playback_id: str
    identity: TimingIdentity
    requested_at: float
    started_at: float | None = None
    stop_requested_at: float | None = None
    interrupt_at: float | None = None
    """Start of the interrupt whose dispatch requested the stop (None for a skip or a shutdown)."""
    stop_acked: bool = False


class PlaybackAttempts:
    """Recent playback attempts by ``playbackId``; every method is called under one lock."""

    def __init__(self, limit: int = RECENT_ATTEMPTS) -> None:
        self._limit = max(1, int(limit))
        self._attempts: OrderedDict[str, PlaybackAttempt] = OrderedDict()

    def requested(self, playback_id: str, identity: TimingIdentity, now: float) -> None:
        """A play request was sent for the segment ``identity`` names."""
        if not playback_id or playback_id in self._attempts:
            return
        self._attempts[playback_id] = PlaybackAttempt(playback_id, identity, now)
        while len(self._attempts) > self._limit:
            self._attempts.popitem(last=False)

    def started(self, playback_id: str, now: float) -> PlaybackAttempt | None:
        """An accepted ``started`` receipt of the attempt still playing; the attempt the first time."""
        attempt = self._attempts.get(playback_id)
        if attempt is None or attempt.started_at is not None or attempt.stop_requested_at is not None:
            return None
        attempt.started_at = now
        return attempt

    def stop_requested(self, playback_id: str, now: float) -> PlaybackAttempt | None:
        """The controller stopped the attempt; the attempt the first time."""
        attempt = self._attempts.get(playback_id)
        if attempt is None or attempt.stop_requested_at is not None:
            return None
        attempt.stop_requested_at = now
        return attempt

    def stop_confirmed(self, playback_id: str, state: str, now: float, window: float) -> PlaybackAttempt | None:
        """An accepted terminal receipt for a stopped attempt, within ``window`` seconds of its stop.

        The attempt the first time; ``None`` for any other attempt, a non-terminal state, a second
        receipt or one too late to say anything about the stop.
        """
        attempt = self._attempts.get(playback_id)
        stopped = None if attempt is None else attempt.stop_requested_at
        if stopped is None or attempt.stop_acked or state not in TERMINAL_RECEIPTS:
            return None
        if now - stopped > window:
            return None
        attempt.stop_acked = True
        return attempt

    def link_interrupt(self, started_at: float, until: float) -> list[PlaybackAttempt]:
        """Attempts stopped by the interrupt dispatched from ``started_at`` to ``until``, oldest first.

        Each attempt is linked to one interrupt only: the one whose dispatch requested its stop.
        """
        linked = [
            attempt
            for attempt in self._attempts.values()
            if attempt.interrupt_at is None
            and attempt.stop_requested_at is not None
            and started_at <= attempt.stop_requested_at <= until
        ]
        for attempt in linked:
            attempt.interrupt_at = started_at
        return linked

    def clear(self) -> None:
        self._attempts.clear()


__all__ = ["PlaybackAttempt", "PlaybackAttempts", "RECENT_ATTEMPTS", "TERMINAL_RECEIPTS"]
