"""Activation worker, adapter lifecycle, and local mic helpers for StreamingASRController."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from ai.asr.audio_input import AUDIO_SOURCE_EXTERNAL, AUDIO_SOURCE_LOCAL
from ai.asr.decode_worker import PcmDecodeWorker

if TYPE_CHECKING:
    from ai.asr.streaming_controller import StreamingASRController


def pause_adapter_safe(controller: StreamingASRController, runner: Any) -> None:
    if runner is None:
        return
    try:
        runner.pause()
    except Exception as exc:
        controller._report_error("pause", exc)


def stop_adapter_safe(
    controller: StreamingASRController,
    runner: Any,
    *,
    report: bool = True,
) -> None:
    if runner is None:
        return
    try:
        runner.stop()
    except Exception as exc:
        if report:
            controller._report_error("stop", exc)
        else:
            controller._log_stop_debug()


def close_decode_worker_safe(
    controller: StreamingASRController,
    worker: PcmDecodeWorker | None,
) -> None:
    if worker is None:
        return
    try:
        worker.close()
    except Exception:
        controller._log_stop_debug()


def stop_local_mic_safe(
    controller: StreamingASRController,
    *,
    report: bool = False,
) -> None:
    with controller._lock:
        mic = controller._local_mic
        controller._local_mic = None
    if mic is None:
        return
    try:
        mic.stop()
    except Exception as exc:
        if report:
            controller._report_error("stop", exc)
        else:
            controller._log_mic_debug("stop")


def pause_local_mic_safe(controller: StreamingASRController) -> None:
    with controller._lock:
        mic = controller._local_mic
    if mic is None:
        return
    try:
        mic.pause()
    except Exception as exc:
        controller._report_error("pause", exc)


def start_or_resume_local_mic(controller: StreamingASRController) -> None:
    with controller._lock:
        if (
            controller._closed
            or not controller._enabled
            or controller._turn_paused
            or controller._audio_source != AUDIO_SOURCE_LOCAL
        ):
            return
        if controller._local_mic is None:
            controller._local_mic = controller._local_mic_factory(
                controller._handle_local_mic_chunk,
                controller._handle_local_mic_error,
            )
        mic = controller._local_mic
    if getattr(mic, "is_running", False):
        mic.resume()
    else:
        mic.start()


def load_adapter_for_generation(
    controller: StreamingASRController, generation: int
) -> Any:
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

    needs_worker_fn = getattr(adapter, "requires_decode_worker", None)
    needs_worker = callable(needs_worker_fn) and bool(needs_worker_fn())
    worker = (
        PcmDecodeWorker(adapter, on_error=controller._report_error)
        if needs_worker
        else None
    )

    with controller._lock:
        controller._loading = False
        stale = controller._closed or generation != controller._generation
        if not stale:
            controller._adapter = adapter
            controller._decode_worker = worker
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
        close_decode_worker_safe(controller, worker)
        stop_adapter_safe(controller, adapter, report=False)
        if retry_activation:
            controller._activate_async()
        return None
    return adapter


def _adapter_accepts_stream(adapter: Any) -> bool:
    accepts = getattr(adapter, "accepts_audio_stream", None)
    return callable(accepts) and bool(accepts())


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
        runner = controller._active_runner_locked()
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

    accepts_stream = _adapter_accepts_stream(adapter)
    try:
        if started:
            runner.resume()
        else:
            if requested_source == AUDIO_SOURCE_EXTERNAL and not accepts_stream:
                raise RuntimeError(
                    "Configured ASR adapter does not support client microphone streaming"
                )
            runner.start()
        status = runner.get_status()
        normalized_status = str(status or "").strip().lower()
        if normalized_status in {"error", "failed", "idle", "paused", "stopped"}:
            raise RuntimeError(
                f"ASR adapter did not enter a running state (status={status!r})"
            )
        if requested_source == AUDIO_SOURCE_LOCAL and accepts_stream:
            start_or_resume_local_mic(controller)
        else:
            stop_local_mic_safe(controller)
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
        stop_local_mic_safe(controller)
        stop_adapter_safe(controller, runner, report=False)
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
            stop_local_mic_safe(controller)
            stop_adapter_safe(controller, runner)
        else:
            pause_local_mic_safe(controller)
            pause_adapter_safe(controller, runner)
        controller._emit_state()
        return
    if clear_transcript:
        controller._emit_event_safe({"type": "asr.partial", "text": ""})
    controller._emit_state()
