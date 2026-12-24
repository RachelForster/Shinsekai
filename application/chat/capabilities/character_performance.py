"""Session capability that keeps how the characters' lines were performed and what they show.

It owns the session's :class:`~application.chat.dialog_media.performance_record.PerformanceRecord`
and :class:`~application.chat.dialog_media.shown_sprites.ShownSprites`, feeds both every playback
settlement and puts them on the runtime (``AppRuntime.performances``, ``AppRuntime.shown_sprites``).
The line director notes each directed line and reads the last one that was heard; the character
handler notes each line's sprite and keeps the one that came on screen last. Both follow an
interrupted turn: lines that never came on do not count.
"""

from __future__ import annotations

from collections.abc import Callable

from application.chat.capabilities.contracts import BaseSessionCapability, SessionRuntimeCapabilityContext
from application.chat.dialog_media.performance_record import (
    PERFORMANCES_SLOT,
    PerformanceRecord,
    said_segments_of,
)
from application.chat.dialog_media.shown_sprites import (
    SHOWN_SPRITES_SLOT,
    ShownSprites,
    presented_segments_of,
)


class CharacterPerformanceSessionCapability(BaseSessionCapability):
    """Own the performance record of one chat session."""

    capability_id = "character_performance"

    def __init__(self) -> None:
        self.performances = PerformanceRecord()
        self.shown_sprites = ShownSprites()
        self._stop_settlements: list[Callable[[], None]] = []

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if context.app_runtime is None:
            return
        playback = getattr(context.app_runtime, "playback", None)
        subscribe = getattr(playback, "subscribe", None)
        if callable(subscribe) and not self._stop_settlements:
            self._stop_settlements = [subscribe(self.performances.settle), subscribe(self.shown_sprites.settle)]
            self.shown_sprites.bind(presented_segments_of(playback))  # only a record that hears settlements waits
        self.performances.bind(said_segments_of(playback))
        PERFORMANCES_SLOT.set(context.app_runtime, self.performances)
        SHOWN_SPRITES_SLOT.set(context.app_runtime, self.shown_sprites)

    def on_shutdown(self) -> None:
        stops, self._stop_settlements = self._stop_settlements, []
        for stop in stops:
            stop()


__all__ = ["CharacterPerformanceSessionCapability"]
