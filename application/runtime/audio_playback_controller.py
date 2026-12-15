"""Backend-neutral blocking control for dialog voice playback."""

from __future__ import annotations

from collections import OrderedDict
import threading
import time
import uuid
from dataclasses import dataclass
from enum import Enum
from typing import Any, Callable, Protocol


class PlaybackState(str, Enum):
    STARTING = "starting"
    STARTED = "started"
    FINISHED = "finished"
    INTERRUPTED = "interrupted"
    FAILED = "failed"
    TIMED_OUT = "timed-out"


TERMINAL_PLAYBACK_STATES = {
    PlaybackState.FINISHED,
    PlaybackState.INTERRUPTED,
    PlaybackState.FAILED,
    PlaybackState.TIMED_OUT,
}

RECENT_PLAYBACKS = 64
"""Ended playbacks whose late receipts are still accepted (and change nothing)."""


@dataclass(frozen=True)
class VoicePlaybackRequest:
    playback_id: str
    character_name: str
    audio_path: str
    volume: float


@dataclass(frozen=True)
class PlaybackResult:
    playback_id: str
    state: PlaybackState
    error: str = ""


PlaybackSignalHandler = Callable[[str, PlaybackState | str, str], bool]


class VoicePlaybackBackend(Protocol):
    def start(
        self,
        request: VoicePlaybackRequest,
        signal: PlaybackSignalHandler,
    ) -> None: ...

    def stop(self, request: VoicePlaybackRequest) -> None: ...


@dataclass
class _ActivePlayback:
    request: VoicePlaybackRequest
    done: threading.Event
    on_started: Callable[[], None] | None
    state: PlaybackState = PlaybackState.STARTING
    error: str = ""
    renderer_id: str = ""
    started_notified: bool = False


class VoicePlaybackController:
    """Own the blocking, completion, and interruption contract for UIWorker."""

    def __init__(
        self,
        backend: VoicePlaybackBackend,
        *,
        interrupt_event: threading.Event | None = None,
        default_timeout_seconds: float = 300.0,
    ) -> None:
        self._backend = backend
        self._interrupt_event = interrupt_event or threading.Event()
        self._default_timeout_seconds = max(1.0, float(default_timeout_seconds))
        self._lock = threading.RLock()
        self._active: _ActivePlayback | None = None
        self._ended: OrderedDict[str, str] = OrderedDict()
        """Recently ended playback ids and the renderer that played each ("" when none said)."""
        self.observer: Any = None
        """Hears ``playback_began(id)`` and ``playback_ended(id, state)`` with the voice's true end;
        optionally ``playback_receipt(id, state, live)`` for each receipt accepted (``live``: for the
        attempt still playing, else a late one for an ended attempt) and ``playback_stop_requested(id)``
        when :meth:`interrupt` stops the attempt. Observing never changes playback."""

    @property
    def interrupt_event(self) -> threading.Event:
        return self._interrupt_event

    @property
    def current_audio_path(self) -> str | None:
        with self._lock:
            active = self._active
            if active is None or active.state in TERMINAL_PLAYBACK_STATES:
                return None
            return active.request.audio_path

    def is_active(self) -> bool:
        with self._lock:
            return bool(
                self._active is not None
                and self._active.state not in TERMINAL_PLAYBACK_STATES
            )

    def prepare_next(self) -> None:
        self._interrupt_event.clear()

    def wait_interruptibly(self, duration_seconds: float) -> bool:
        """Wait for dialog pacing. Return False when interrupted."""
        duration = max(0.0, float(duration_seconds))
        return not self._interrupt_event.wait(timeout=duration)

    def play_and_wait(
        self,
        *,
        character_name: str,
        audio_path: str,
        volume: float = 1.0,
        minimum_duration_seconds: float = 0.0,
        timeout_seconds: float | None = None,
        on_started: Callable[[], None] | None = None,
    ) -> PlaybackResult:
        request = VoicePlaybackRequest(
            playback_id=uuid.uuid4().hex,
            character_name=str(character_name or ""),
            audio_path=str(audio_path or ""),
            volume=min(1.0, max(0.0, float(volume))),
        )
        active = _ActivePlayback(
            request=request,
            done=threading.Event(),
            on_started=on_started,
        )
        with self._lock:
            if self._active is not None:
                raise RuntimeError("dialog voice playback is already active")
            self._active = active
            interrupted_before_start = self._interrupt_event.is_set()
            if interrupted_before_start:
                active.state = PlaybackState.INTERRUPTED
                active.done.set()

        started_at = time.monotonic()
        self._notify("playback_began", request.playback_id)
        try:
            if not interrupted_before_start:
                try:
                    with self._lock:
                        if active.state not in TERMINAL_PLAYBACK_STATES:
                            self._backend.start(request, self.handle_signal)
                except Exception as exc:
                    self._finish_active(
                        request.playback_id,
                        PlaybackState.FAILED,
                        str(exc),
                        stop_backend=True,
                    )

            timeout = (
                self._default_timeout_seconds
                if timeout_seconds is None
                else max(0.01, float(timeout_seconds))
            )
            if not active.done.wait(timeout=timeout):
                self._finish_active(
                    request.playback_id,
                    PlaybackState.TIMED_OUT,
                    "dialog voice playback timed out",
                    stop_backend=True,
                )

            with self._lock:
                state = active.state
                error = active.error

            remaining = max(
                0.0,
                float(minimum_duration_seconds) - (time.monotonic() - started_at),
            )
            if state in {
                PlaybackState.FINISHED,
                PlaybackState.FAILED,
                PlaybackState.TIMED_OUT,
            } and remaining > 0:
                if self._interrupt_event.wait(timeout=remaining):
                    state = PlaybackState.INTERRUPTED
        finally:
            with self._lock:
                if self._active is active:
                    self._active = None
                self._ended[request.playback_id] = active.renderer_id
                self._ended.move_to_end(request.playback_id)
                while len(self._ended) > RECENT_PLAYBACKS:
                    self._ended.popitem(last=False)
                voice_state = active.state  # how the voice ended, before any minimum-duration wait
            self._notify("playback_ended", request.playback_id, voice_state)

        return PlaybackResult(
            playback_id=request.playback_id,
            state=state,
            error=error,
        )

    def handle_signal(
        self,
        playback_id: str,
        state: PlaybackState | str,
        error: str = "",
        *,
        renderer_id: str = "",
    ) -> bool:
        try:
            normalized_state = (
                state if isinstance(state, PlaybackState) else PlaybackState(str(state))
            )
        except ValueError:
            return False

        callback: Callable[[], None] | None = None
        stop_request: VoicePlaybackRequest | None = None
        normalized_renderer_id = str(renderer_id or "").strip()
        late: bool | None = None
        with self._lock:
            active = self._active
            playback_id = str(playback_id or "")
            # A receipt for a playback that already ended (the stage reports its stop after the
            # backend gave up, or twice) is accepted and changes nothing: not even the interrupt.
            if active is None or active.request.playback_id != playback_id:
                owner = self._ended.get(playback_id)
                late = owner is not None and _same_renderer(owner, normalized_renderer_id)
            elif active.state in TERMINAL_PLAYBACK_STATES:
                late = _same_renderer(active.renderer_id, normalized_renderer_id)
            else:
                if normalized_renderer_id:
                    if (
                        active.renderer_id
                        and active.renderer_id != normalized_renderer_id
                        and normalized_state is not PlaybackState.STARTED
                    ):
                        return False
                    active.renderer_id = normalized_renderer_id
                if normalized_state is PlaybackState.STARTED:
                    active.state = normalized_state
                    if not active.started_notified:
                        active.started_notified = True
                        callback = active.on_started
                elif normalized_state in TERMINAL_PLAYBACK_STATES:
                    active.state = normalized_state
                    active.error = str(error or "")
                    if normalized_state is PlaybackState.INTERRUPTED:
                        self._interrupt_event.set()
                    if normalized_state in {
                        PlaybackState.FAILED,
                        PlaybackState.INTERRUPTED,
                    }:
                        stop_request = active.request
                    active.done.set()
                else:
                    return False

        # The observer hears only accepted receipts, outside the lock; ``live`` is False for a late one.
        if late is not None:
            if late:
                self._notify("playback_receipt", playback_id, normalized_state, False)
            return late
        self._notify("playback_receipt", playback_id, normalized_state, True)  # before the callbacks run
        if callback is not None:
            try:
                callback()
            except Exception:
                pass
        if stop_request is not None:
            try:
                self._backend.stop(stop_request)
            except Exception:
                pass
        return True

    def interrupt(self) -> bool:
        self._interrupt_event.set()
        with self._lock:
            active = self._active
            if active is None or active.state in TERMINAL_PLAYBACK_STATES:
                return False
            active.state = PlaybackState.INTERRUPTED
            active.done.set()
            request = active.request
        self._notify("playback_stop_requested", request.playback_id)
        try:
            self._backend.stop(request)
        except Exception:
            pass
        return True

    def shutdown(self) -> None:
        self.interrupt()

    def _notify(self, method: str, *args: Any) -> None:
        callback = getattr(self.observer, method, None)
        if callable(callback):
            try:
                callback(*args)
            except Exception:
                pass

    def _finish_active(
        self,
        playback_id: str,
        state: PlaybackState,
        error: str,
        *,
        stop_backend: bool,
    ) -> bool:
        with self._lock:
            active = self._active
            if active is None or active.request.playback_id != playback_id:
                return False
            if active.state in TERMINAL_PLAYBACK_STATES:
                return False
            active.state = state
            active.error = error
            active.done.set()
            request = active.request
        if stop_backend:
            try:
                self._backend.stop(request)
            except Exception:
                pass
        return True


def _same_renderer(owner: str, renderer_id: str) -> bool:
    return not owner or not renderer_id or owner == renderer_id


class FrontendVoicePlaybackBackend:
    """Emit playback requests; completion arrives through frontend signals."""

    def __init__(self, ui_updates: object) -> None:
        self._ui_updates = ui_updates

    def start(
        self,
        request: VoicePlaybackRequest,
        signal: PlaybackSignalHandler,
    ) -> None:
        del signal
        self._ui_updates.post_tts_play(
            request.character_name,
            request.audio_path,
            playback_id=request.playback_id,
            volume=request.volume,
        )

    def stop(self, request: VoicePlaybackRequest) -> None:
        self._ui_updates.post_tts_skip(playback_id=request.playback_id)


class UnavailableVoicePlaybackBackend:
    """Fail immediately when the configured native audio channel is unavailable."""

    def start(
        self,
        request: VoicePlaybackRequest,
        signal: PlaybackSignalHandler,
    ) -> None:
        signal(
            request.playback_id,
            PlaybackState.FAILED,
            "dialog voice playback backend is unavailable",
        )

    def stop(self, request: VoicePlaybackRequest) -> None:
        del request
