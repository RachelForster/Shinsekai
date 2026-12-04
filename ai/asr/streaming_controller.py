"""Streaming ASR lifecycle controller."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from typing import Any

from ai.asr.controller_activation import (
    activate_adapter_worker,
    pause_adapter_safe,
    stop_adapter_safe,
)
from ai.asr.transcript_state import append_hold_piece, merge_final_piece
from sdk.adapters.asr import (
    AUDIO_SOURCE_EXTERNAL,
    AUDIO_SOURCE_LOCAL,
    ASRAdapter,
    TranscriptionCallback,
    normalize_audio_source,
)

_log = logging.getLogger(__name__)

EventEmitter = Callable[[dict[str, Any]], None]
AdapterFactory = Callable[[TranscriptionCallback], ASRAdapter]


class StreamingASRController:
    """Run the configured ASR adapter for the non-Qt streaming chat runtime."""

    def __init__(
        self,
        *,
        adapter_factory: AdapterFactory,
        emit_event: EventEmitter,
        submit_final: Callable[[str], bool | None],
        on_loading_changed: Callable[[bool], None] | None = None,
        on_error: Callable[[str, BaseException], None] | None = None,
        resume_delay_seconds: float = 0.5,
        silence_submit_seconds: float = 3.5,
    ) -> None:
        self._adapter_factory = adapter_factory
        self._emit_event = emit_event
        self._submit_final = submit_final
        self._on_loading_changed = on_loading_changed
        self._on_error = on_error
        self._resume_delay_seconds = max(0.0, float(resume_delay_seconds))
        self._silence_submit_seconds = max(0.0, float(silence_submit_seconds))

        self._lock = threading.RLock()
        self._callback_lock = threading.RLock()
        self._adapter: ASRAdapter | None = None
        self._enabled = False
        self._active = False
        self._started = False
        self._activating = False
        self._loading = False
        self._turn_paused = False
        self._closed = False
        self._generation = 0
        self._clear_on_activation = False
        self._resume_timer: threading.Timer | None = None
        self._silence_timer: threading.Timer | None = None
        self._silence_generation = 0
        self._original_text = ""
        self._current_text = ""
        self._hold_to_talk = False
        self._finishing_hold = False
        self._hold_adapter_warm = False
        self._audio_source: str = AUDIO_SOURCE_LOCAL
        self._audio_owner: str = ""
        self._started_audio_source: str | None = None

    @property
    def enabled(self) -> bool:
        with self._lock:
            return self._enabled and not self._closed

    def user_resume(
        self,
        *,
        audio_source: str = AUDIO_SOURCE_LOCAL,
        owner_renderer_id: str = "",
    ) -> None:
        """Enable ASR, loading the selected adapter lazily on first use."""
        requested = normalize_audio_source(audio_source)
        if self._hold_to_talk or self._finishing_hold:
            self.user_pause()
        adapter_to_stop: ASRAdapter | None = None
        with self._lock:
            if self._closed:
                return
            if self._started and self._started_audio_source != requested:
                adapter_to_stop = self._adapter
                self._started = False
                self._active = False
                self._started_audio_source = None
            self._enabled = True
            self._turn_paused = False
            self._clear_on_activation = True
            self._hold_adapter_warm = False
            self._audio_source = requested
            self._audio_owner = str(owner_renderer_id or "").strip()
            self._cancel_resume_timer_locked()
            self._cancel_silence_timer_locked()
        if adapter_to_stop is not None:
            self._stop_adapter(adapter_to_stop)
        self._emit_state()
        self._activate_async()

    def user_pause(self, *, expected_owner: str = "") -> None:
        """Disable ASR and release capture until the user enables it again."""
        owner_filter = str(expected_owner or "").strip()
        with self._lock:
            if self._closed:
                return
            if owner_filter and self._audio_owner != owner_filter:
                return
            self._enabled = False
            self._active = False
            self._turn_paused = False
            self._clear_on_activation = False
            self._hold_to_talk = False
            self._hold_adapter_warm = False
            self._audio_owner = ""
            self._audio_source = AUDIO_SOURCE_LOCAL
            self._started_audio_source = None
            self._cancel_resume_timer_locked()
            self._cancel_silence_timer_locked()
            adapter = self._adapter if self._started else None
            self._started = False
        self._stop_adapter(adapter)
        self._emit_state()

    def begin_hold(
        self,
        *,
        audio_source: str = AUDIO_SOURCE_LOCAL,
        owner_renderer_id: str = "",
    ) -> None:
        """Collect a single utterance until an explicit release, without auto-send."""
        requested = normalize_audio_source(audio_source)
        with self._lock:
            if self._closed or self._hold_to_talk or self._finishing_hold:
                return
            reuse_warm_adapter = (
                self._hold_adapter_warm
                and self._adapter is not None
                and self._started
                and self._started_audio_source == requested
            )
        if not reuse_warm_adapter:
            self.user_pause()
        with self._lock:
            if self._closed:
                return
            self._hold_to_talk = True
            self._hold_adapter_warm = False
            self._enabled = True
            self._audio_source = requested
            self._audio_owner = str(owner_renderer_id or "").strip()
            self._original_text = self._current_text = ""
            self._clear_on_activation = False
        self._emit_event_safe({"type": "asr.partial", "text": ""})
        self._activate_async()

    def finish_hold(self, *, cancel: bool = False) -> None:
        """Drain the decoder before submitting once; cancellation never submits."""
        with self._lock:
            if not self._hold_to_talk or self._finishing_hold:
                return
            self._finishing_hold = True
            adapter = self._adapter if self._started else None
            if cancel or adapter is None:
                self._enabled = False
            self._cancel_silence_timer_locked()
        failed = False
        kept_warm = False
        try:
            if adapter is not None:
                kept_warm = bool(adapter.finish_hold(cancel=cancel))
        except Exception:
            failed = True
            self._stop_adapter(adapter)
            raise
        finally:
            with self._callback_lock:
                with self._lock:
                    text = self._current_text.strip()
                    submit = (
                        bool(text)
                        and adapter is not None
                        and self._hold_to_talk
                        and not (cancel or failed or self._closed)
                    )
                    self._hold_to_talk = False
                    self._finishing_hold = False
                    self._enabled = self._active = False
                    self._started = kept_warm and not failed and not self._closed
                    self._hold_adapter_warm = self._started
                    self._turn_paused = False
                    self._audio_owner = ""
                    if not self._started:
                        self._started_audio_source = None
                        self._audio_source = AUDIO_SOURCE_LOCAL
                if submit:
                    try:
                        if self._submit_final(text) is False:
                            raise RuntimeError(
                                "Voice input could not be sent; the transcript was kept in the input box."
                            )
                    except Exception:
                        self._emit_event_safe({"type": "asr.partial", "text": text})
                        self._emit_state()
                        raise
                    self._emit_event_safe({"type": "asr.final", "text": text})
                    self._emit_state()
                elif cancel:
                    self._emit_event_safe({"type": "asr.partial", "text": ""})
                    self._emit_state()
                else:
                    self._emit_state()

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        """Forward external client PCM bytes to the active ASR adapter."""
        if not pcm_int16_16k:
            return
        with self._lock:
            if (
                self._closed
                or not self._enabled
                or self._turn_paused
                or not self._active
                or self._audio_source != AUDIO_SOURCE_EXTERNAL
            ):
                return
            adapter = self._adapter
        if adapter is not None:
            adapter.feed_audio(pcm_int16_16k)

    def pause_for_turn(self) -> bool:
        """Temporarily pause an enabled adapter while a chat turn is processed."""
        if self._hold_to_talk:
            self.finish_hold(cancel=True)
            return True
        with self._lock:
            if self._closed or not self._enabled:
                return False
            self._turn_paused = True
            self._active = False
            self._cancel_resume_timer_locked()
            self._cancel_silence_timer_locked()
            adapter = self._adapter if self._started else None
        self._pause_adapter(adapter)
        self._emit_state()
        return True

    def reply_finished(self) -> None:
        """Resume a turn-paused adapter after the same delay used by the Qt UI."""
        with self._lock:
            if self._closed or not self._enabled or not self._turn_paused:
                return
            self._cancel_resume_timer_locked()
            timer = threading.Timer(self._resume_delay_seconds, self._resume_after_delay)
            timer.daemon = True
            self._resume_timer = timer
        timer.start()

    def close(self) -> None:
        """Stop the adapter and discard any in-flight lazy initialization."""
        with self._lock:
            if self._closed:
                return
            self._closed = True
            self._enabled = False
            self._active = False
            self._turn_paused = False
            self._generation += 1
            self._cancel_resume_timer_locked()
            self._cancel_silence_timer_locked()
            adapter = self._adapter
            self._adapter = None
            self._started = False
            self._hold_adapter_warm = False
            self._audio_owner = ""
            self._audio_source = AUDIO_SOURCE_LOCAL
            self._started_audio_source = None
        with self._callback_lock:
            pass
        self._stop_adapter(adapter)

    def _resume_after_delay(self) -> None:
        with self._lock:
            self._resume_timer = None
            if self._closed or not self._enabled or not self._turn_paused:
                return
            self._turn_paused = False
            self._clear_on_activation = True
        self._activate_async()

    def _activate_async(self) -> None:
        with self._lock:
            if (
                self._closed
                or not self._enabled
                or self._turn_paused
                or self._active
                or self._activating
            ):
                return
            self._activating = True
            self._generation += 1
            generation = self._generation
        self._emit_state()
        threading.Thread(
            target=self._activate_worker,
            args=(generation,),
            daemon=True,
            name="shinsekai-streaming-asr",
        ).start()

    def _activate_worker(self, generation: int) -> None:
        activate_adapter_worker(self, generation)

    def _handle_transcription(self, text: str, is_partial: bool) -> None:
        with self._callback_lock:
            self._process_transcription(text, is_partial)

    def _process_transcription(self, text: str, is_partial: bool) -> None:
        raw_text = str(text or "")
        with self._lock:
            if self._closed or not self._enabled or self._turn_paused:
                return
            adapter = self._adapter
            language = str(getattr(adapter, "language", "") or "").strip().lower()
            if self._hold_to_talk:
                next_current, next_original, has_content = append_hold_piece(
                    self._original_text, raw_text, language, is_partial=is_partial
                )
                if not has_content:
                    return
                self._current_text = next_current
                self._original_text = next_original
                self._emit_event_safe({"type": "asr.partial", "text": self._current_text})
                return
            if is_partial:
                if not raw_text:
                    return
                previous = self._current_text
                self._current_text = f"{self._original_text}{raw_text}"
                displayed = self._current_text
                if displayed != previous or self._silence_timer is None:
                    self._schedule_silence_submit_locked()
            else:
                self._cancel_silence_timer_locked()
                next_current, next_original, displayed, has_content = merge_final_piece(
                    self._original_text, self._current_text, raw_text, language
                )
                if not has_content:
                    return
                self._current_text = next_current
                self._original_text = next_original
                self._turn_paused = True
                self._active = False
                active_adapter = adapter

        if is_partial:
            self._emit_event_safe({"type": "asr.partial", "text": displayed})
            return

        with self._lock:
            if self._closed or not self._enabled or not self._turn_paused:
                return
        self._pause_adapter(active_adapter)
        try:
            accepted = self._submit_final(displayed)
        except BaseException as exc:
            self._report_error("submit", exc)
            accepted = False
        if accepted is False:
            with self._lock:
                if not self._closed and self._enabled:
                    self._turn_paused = False
                    self._clear_on_activation = True
            self._activate_async()
            return
        self._emit_event_safe({"type": "asr.final", "text": displayed})
        self._emit_state()

    def _pause_adapter(self, adapter: ASRAdapter | None) -> None:
        pause_adapter_safe(self, adapter)

    def _stop_adapter(self, adapter: ASRAdapter | None, *, report: bool = True) -> None:
        stop_adapter_safe(self, adapter, report=report)

    def _log_stop_debug(self) -> None:
        _log.debug("Failed to stop streaming ASR adapter", exc_info=True)

    def _emit_state(self) -> None:
        with self._lock:
            enabled = self._enabled and not self._closed
            running = enabled and self._active and not self._turn_paused
            loading = enabled and not self._turn_paused and (
                self._loading or (self._activating and not self._started)
            )
            audio_source = self._audio_source
            owner = self._audio_owner
        event: dict[str, Any] = {
            "type": "asr.state", "enabled": enabled, "loading": loading, "running": running,
        }
        if enabled and audio_source == AUDIO_SOURCE_EXTERNAL:
            event["audioSource"] = "client"
            if owner:
                event["ownerRendererId"] = owner
        self._emit_event_safe(event)

    def _emit_event_safe(self, event: dict[str, Any]) -> None:
        with self._callback_lock:
            with self._lock:
                if self._closed:
                    return
            try:
                self._emit_event(event)
            except Exception as exc:
                self._report_error("event", exc)

    def _notify_loading(self, loading: bool) -> None:
        callback = self._on_loading_changed
        if callback is None:
            return
        try:
            callback(loading)
        except Exception as exc:
            self._report_error("loading", exc)

    def _report_error(self, operation: str, exc: BaseException) -> None:
        _log.error(
            "Streaming ASR %s failed: %s", operation, exc, exc_info=(type(exc), exc, exc.__traceback__),
        )
        callback = self._on_error
        with self._lock:
            closed = self._closed
        if callback is not None and not closed:
            try:
                callback(operation, exc)
            except Exception:
                _log.debug("Streaming ASR error callback failed", exc_info=True)

    def _cancel_resume_timer_locked(self) -> None:
        timer = self._resume_timer
        self._resume_timer = None
        if timer is not None:
            timer.cancel()

    def _schedule_silence_submit_locked(self) -> None:
        self._cancel_silence_timer_locked()
        if self._silence_submit_seconds <= 0:
            return
        timer = threading.Timer(
            self._silence_submit_seconds, self._submit_after_silence, args=(self._silence_generation,),
        )
        timer.daemon = True
        self._silence_timer = timer
        timer.start()

    def _submit_after_silence(self, generation: int) -> None:
        with self._lock:
            if generation != self._silence_generation:
                return
            self._silence_timer = None
            if (
                self._closed
                or not self._enabled
                or not self._active
                or self._turn_paused
            ):
                return
            displayed = self._current_text.strip()
        if not displayed:
            return
        _log.info(
            "Streaming ASR finalized transcript after %.1fs of silence",
            self._silence_submit_seconds,
        )
        self._handle_transcription(displayed, False)

    def _cancel_silence_timer_locked(self) -> None:
        self._silence_generation += 1
        timer = self._silence_timer
        self._silence_timer = None
        if timer is not None:
            timer.cancel()
