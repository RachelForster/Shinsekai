"""Let the latency probe hear the voice playback controller and the end of each turn.

The controller has one ``observer``. :class:`PlaybackLatencyObserver` takes that place, gives the
probe each attempt's request, accepted receipts and stop requests, and passes every call on to the
observer it wraps (the playback settlement) unchanged, so what was heard settles as before. It also
listens for turn ends on the turn service, for the probe's per-turn record with its outcome.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sdk.logging import get_logger

from .turn_latency import TurnLatencyProbe, latency_probe

logger = get_logger(__name__)


class PlaybackLatencyObserver:
    """The controller's observer: the probe first (its failures are swallowed), then ``forward_to``."""

    def __init__(self, probe: TurnLatencyProbe, *, forward_to: Any = None) -> None:
        self.probe = probe
        self.forward_to = forward_to
        self._stop_listening: Callable[[], None] | None = None

    def playback_began(self, playback_id: str) -> None:
        self._time("playback_requested", playback_id)
        self._forward("playback_began", playback_id)

    def playback_ended(self, playback_id: str, state: Any) -> None:
        self._forward("playback_ended", playback_id, state)

    def playback_receipt(self, playback_id: str, state: Any, live: bool) -> None:
        self._time("playback_receipt", playback_id, state, live)
        self._forward("playback_receipt", playback_id, state, live)

    def playback_stop_requested(self, playback_id: str) -> None:
        self._time("playback_stop_requested", playback_id)
        self._forward("playback_stop_requested", playback_id)

    def listen_to_turns(self, turn_service: Any) -> None:
        """Hear each turn's end on ``turn_service`` (a later call replaces the service)."""
        self.close()
        add = getattr(turn_service, "add_turn_listener", None)
        if callable(add):
            self._stop_listening = add(on_end=lambda turn, outcome: self._time("turn_ended", turn, outcome))

    def close(self) -> None:
        """Stop listening for turn ends."""
        stop, self._stop_listening = self._stop_listening, None
        if callable(stop):
            stop()

    def _time(self, method: str, *args: Any) -> None:
        try:
            getattr(self.probe, method)(*args)
        except Exception:  # noqa: BLE001 - timing never changes playback, turns or their settlement
            logger.debug("Could not time a playback or turn event", exc_info=True)

    def _forward(self, method: str, *args: Any) -> None:
        callback = getattr(self.forward_to, method, None)
        if callable(callback):
            callback(*args)


def watch_playback_latency(
    controller: Any,
    *,
    forward_to: Any = None,
    turn_service: Any = None,
    probe: TurnLatencyProbe | None = None,
) -> PlaybackLatencyObserver:
    """Make ``controller`` report to the latency probe and to ``forward_to`` (its previous observer)."""
    previous = getattr(controller, "observer", None)
    if isinstance(previous, PlaybackLatencyObserver):
        previous.close()
    observer = PlaybackLatencyObserver(probe or latency_probe, forward_to=forward_to)
    if turn_service is not None:
        observer.listen_to_turns(turn_service)
    controller.observer = observer
    return observer


__all__ = ["PlaybackLatencyObserver", "watch_playback_latency"]
