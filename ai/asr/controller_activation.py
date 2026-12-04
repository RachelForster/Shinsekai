"""Activation worker and adapter lifecycle helpers for StreamingASRController."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sdk.adapters.asr import AUDIO_SOURCE_EXTERNAL, AUDIO_SOURCE_LOCAL, ASRAdapter

if TYPE_CHECKING:
    from ai.asr.streaming_controller import StreamingASRController


def pause_adapter_safe(controller: StreamingASRController, adapter: ASRAdapter | None) -> None:
    if adapter is None:
        return
    try:
        adapter.pause()
    except Exception as exc:
        controller._report_error("pause", exc)


def stop_adapter_safe(
    controller: StreamingASRController,
    adapter: ASRAdapter | None,
    *,
    report: bool = True,
) -> None:
    if adapter is None:
        return
    try:
        adapter.stop()
    except Exception as exc:
        if report:
            controller._report_error("stop", exc)
        else:
            controller._log_stop_debug()


def load_adapter_for_generation(
    controller: StreamingASRController, generation: int
) -> ASRAdapter | None:
    with controller._lock:
        adapter = controller._adapter
        should_load = adapter is None
        if should_load:
            controller._loading = True
    if not should_load:
        return adapter

    controller._notify_loading(True)
    try:
        adapter = controller._adapter_factory(controller._handle_transcription)
    except BaseException as exc:
        with controller._lock:
            if generation == controller._generation:
                controller._activating = False
                controller._loading = False
                controller._enabled = False
                controller._audio_owner = ""
                controller._audio_source = AUDIO_SOURCE_LOCAL
                controller._started_audio_source = None
        controller._notify_loading(False)
        controller._report_error("load", exc)
        controller._emit_state()
        return None

    with controller._lock:
        controller._loading = False
        stale = controller._closed or generation != controller._generation
        if not stale:
            controller._adapter = adapter
    controller._notify_loading(False)
    if stale:
        with controller._lock:
            controller._activating = False
            retry_activation = (
                not controller._closed
                and controller._enabled
                and not controller._turn_paused
                and not controller._active
            )
        stop_adapter_safe(controller, adapter, report=False)
        if retry_activation:
            controller._activate_async()
        return None
    return adapter


def activate_adapter_worker(controller: StreamingASRController, generation: int) -> None:
    adapter = load_adapter_for_generation(controller, generation)
    if adapter is None:
        return

    with controller._lock:
        should_activate = (
            not controller._closed
            and generation == controller._generation
            and controller._enabled
            and not controller._turn_paused
        )
        started = controller._started
        requested_source = controller._audio_source
    if not should_activate:
        with controller._lock:
            if generation == controller._generation:
                controller._activating = False
            retry_activation = (
                not controller._closed
                and controller._enabled
                and not controller._turn_paused
                and not controller._active
            )
        if retry_activation:
            controller._activate_async()
        return

    try:
        if started:
            adapter.resume()
        else:
            if requested_source == AUDIO_SOURCE_EXTERNAL:
                supports = getattr(adapter, "supports_external_audio", None)
                if not (callable(supports) and supports()):
                    raise RuntimeError(
                        "Configured ASR adapter does not support client microphone streaming"
                    )
            set_source = getattr(adapter, "set_audio_source", None)
            if callable(set_source):
                set_source(requested_source)
            adapter.start()
        status = adapter.get_status()
        normalized_status = str(status or "").strip().lower()
        if normalized_status in {"error", "failed", "idle", "paused", "stopped"}:
            raise RuntimeError(
                f"ASR adapter did not enter a running state (status={status!r})"
            )
    except BaseException as exc:
        with controller._lock:
            if generation == controller._generation:
                controller._activating = False
                controller._active = False
                controller._enabled = False
                controller._started = False
                controller._started_audio_source = None
                controller._audio_owner = ""
                controller._audio_source = AUDIO_SOURCE_LOCAL
        stop_adapter_safe(controller, adapter, report=False)
        controller._report_error("start", exc)
        controller._emit_state()
        return

    with controller._lock:
        controller._started = True
        controller._started_audio_source = requested_source
        controller._activating = False
        should_remain_active = (
            not controller._closed
            and generation == controller._generation
            and controller._enabled
            and not controller._turn_paused
        )
        controller._active = should_remain_active
        clear_transcript = should_remain_active and controller._clear_on_activation
        if clear_transcript:
            controller._clear_on_activation = False
            controller._original_text = ""
            controller._current_text = ""

    if not should_remain_active:
        with controller._lock:
            closed = controller._closed
            enabled = controller._enabled
        if closed or not enabled:
            with controller._lock:
                controller._started = False
                controller._started_audio_source = None
            stop_adapter_safe(controller, adapter)
        else:
            pause_adapter_safe(controller, adapter)
        controller._emit_state()
        return
    if clear_transcript:
        controller._emit_event_safe({"type": "asr.partial", "text": ""})
    controller._emit_state()
