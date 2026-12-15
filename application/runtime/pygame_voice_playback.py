"""Dialog voice playback on a local pygame mixer channel (desktop runs without a React stage).

The backend reports each attempt the way the React stage does (``VoicePlaybackSignal`` in
``frontend/src/shared/platform/voicePlayback.ts``), naming the attempt by its ``playbackId``:
``started`` once the channel plays it, then exactly one terminal receipt:

* ``finished`` when the channel ran out;
* ``interrupted`` once a stop silenced it (an interrupt, a timeout, a failure reported to the
  controller), sent right after the channel stopped, so a stop is confirmed like the stage's;
* ``failed`` when the sound could not be loaded or played, or the wait on the channel broke.

The receipts go to the controller's signal handler; a stop the controller asked for gets its
``interrupted`` as a late receipt, which changes nothing and confirms the stop.
"""

from __future__ import annotations

import threading
import time
from typing import Callable

from .audio_playback_controller import (
    PlaybackSignalHandler,
    PlaybackState,
    VoicePlaybackRequest,
)


class PygameVoicePlaybackBackend:
    """Adapt a pygame mixer channel to the same playback signal protocol."""

    def __init__(
        self,
        *,
        channel: object,
        sound_factory: Callable[[str], object],
        ui_updates: object,
        poll_interval_seconds: float = 0.05,
    ) -> None:
        self._channel = channel
        self._sound_factory = sound_factory
        self._ui_updates = ui_updates
        self._poll_interval_seconds = max(0.01, float(poll_interval_seconds))
        self._lock = threading.Lock()
        self._current_id = ""
        self._current_sound: object | None = None
        self._current_signal: PlaybackSignalHandler | None = None

    def start(
        self,
        request: VoicePlaybackRequest,
        signal: PlaybackSignalHandler,
    ) -> None:
        try:
            sound = self._sound_factory(request.audio_path)
            sound.set_volume(request.volume)
            self._channel.play(sound)
        except Exception as exc:
            signal(request.playback_id, PlaybackState.FAILED, str(exc))
            return
        with self._lock:
            self._current_id = request.playback_id
            self._current_sound = sound
            self._current_signal = signal
        try:
            self._ui_updates.post_tts_play(
                request.character_name,
                request.audio_path,
                playback_id=request.playback_id,
                volume=request.volume,
            )
        except Exception as exc:
            self._fail(request, exc)
            return
        signal(request.playback_id, PlaybackState.STARTED, "")
        threading.Thread(
            target=self._wait_for_channel,
            args=(request, signal),
            name=f"dialog-audio-{request.playback_id[:8]}",
            daemon=True,
        ).start()

    def stop(self, request: VoicePlaybackRequest) -> None:
        taken = self._take(request.playback_id)
        if taken is None:
            return  # not playing any more: its terminal receipt went out when it ended
        sound, signal = taken
        try:
            self._channel.stop()
        except Exception as exc:
            signal(request.playback_id, PlaybackState.FAILED, str(exc))
            raise
        _stop_sound(sound)
        signal(request.playback_id, PlaybackState.INTERRUPTED, "")  # the channel is silent now
        self._ui_updates.post_tts_skip(playback_id=request.playback_id)

    def _take(self, playback_id: str) -> tuple[object | None, PlaybackSignalHandler] | None:
        """End ``playback_id`` if it still plays; whoever ends it sends its one terminal receipt."""
        with self._lock:
            signal = self._current_signal
            if not playback_id or self._current_id != playback_id or signal is None:
                return None
            sound = self._current_sound
            self._current_id = ""
            self._current_sound = None
            self._current_signal = None
        return sound, signal

    def _fail(self, request: VoicePlaybackRequest, error: Exception) -> None:
        """Silence a voice that can no longer be followed, as a stop would, and report it failed."""
        taken = self._take(request.playback_id)
        if taken is None:
            return
        sound, signal = taken
        try:
            self._channel.stop()
        except Exception:
            pass
        _stop_sound(sound)
        signal(request.playback_id, PlaybackState.FAILED, str(error))
        try:
            self._ui_updates.post_tts_skip(playback_id=request.playback_id)
        except Exception:
            pass

    def _wait_for_channel(
        self,
        request: VoicePlaybackRequest,
        signal: PlaybackSignalHandler,
    ) -> None:
        try:
            while True:
                with self._lock:
                    if self._current_id != request.playback_id:
                        return  # stopped: the stop sent the receipt
                if not self._channel.get_busy():
                    break
                time.sleep(self._poll_interval_seconds)
        except Exception as exc:
            self._fail(request, exc)
            return
        if self._take(request.playback_id) is not None:
            signal(request.playback_id, PlaybackState.FINISHED, "")


def _stop_sound(sound: object | None) -> None:
    if sound is not None:
        try:
            sound.stop()
        except Exception:
            pass


__all__ = ["PygameVoicePlaybackBackend"]
