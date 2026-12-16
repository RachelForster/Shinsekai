"""Session capability that keeps how the characters' heard lines were performed.

It owns the session's :class:`~application.chat.dialog_media.performance_record.PerformanceRecord`,
feeds it every playback settlement and puts it on the runtime (``AppRuntime.performances``), where
the line director notes each directed line and reads the last one that was heard.
"""

from __future__ import annotations

from collections.abc import Callable

from application.chat.capabilities.contracts import BaseSessionCapability, SessionRuntimeCapabilityContext
from application.chat.dialog_media.performance_record import PerformanceRecord, said_segments_of


class CharacterPerformanceSessionCapability(BaseSessionCapability):
    """Own the performance record of one chat session."""

    capability_id = "character_performance"

    def __init__(self) -> None:
        self.performances = PerformanceRecord()
        self._stop_settlements: Callable[[], None] | None = None

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if context.app_runtime is None:
            return
        playback = getattr(context.app_runtime, "playback", None)
        subscribe = getattr(playback, "subscribe", None)
        if callable(subscribe) and self._stop_settlements is None:
            self._stop_settlements = subscribe(self.performances.settle)
        self.performances.bind(said_segments_of(playback))
        context.app_runtime.performances = self.performances

    def on_shutdown(self) -> None:
        if self._stop_settlements is not None:
            self._stop_settlements()
            self._stop_settlements = None


__all__ = ["CharacterPerformanceSessionCapability"]
