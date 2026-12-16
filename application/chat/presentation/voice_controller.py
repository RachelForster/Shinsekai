"""Stage voice clip playback, prefetch, and skip events."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any


class StageVoiceController:
    """Emit ``tts.*`` events that drive the stage's voice player."""

    def __init__(
        self,
        *,
        emit: Callable[[dict[str, Any]], None],
        media_url: Callable[[str], str],
        character_lookup: Callable[[str], Any],
    ) -> None:
        self._emit = emit
        self._media_url = media_url
        self._character_lookup = character_lookup

    def _character_volume(self, character_name: str) -> float:
        try:
            character = self._character_lookup(character_name)
            if character is not None:
                return float(getattr(character, "speech_volume", 1.0) or 1.0)
        except Exception:
            pass
        return 1.0

    def play(
        self, character_name: str, audio_path: str, *,
        playback_id: str = "", volume: float | None = None,
    ) -> None:
        resolved_volume = self._character_volume(character_name) if volume is None else volume
        payload: dict[str, Any] = {
            "type": "tts.play", "characterName": str(character_name or ""),
            "url": self._media_url(audio_path), "volume": min(1.0, max(0.0, float(resolved_volume))),
        }
        if playback_id:
            payload["playbackId"] = str(playback_id)
        self._emit(payload)

    def prefetch(self, audio_path: str) -> None:
        """Lets the stage download a clip that plays later in the line, so it starts without a gap."""
        if audio_path:
            # Same spelling as the clip's tts.play (the presenter plays Path(...).as_posix()): the stage
            # finds the downloaded clip by its URL, and a backslash path would never match on Windows.
            self._emit({"type": "tts.prefetch", "url": self._media_url(Path(audio_path).as_posix())})

    def skip(self, *, playback_id: str = "") -> None:
        payload: dict[str, Any] = {"type": "tts.skip"}
        if playback_id:
            payload["playbackId"] = str(playback_id)
        self._emit(payload)
