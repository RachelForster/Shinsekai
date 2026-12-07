"""Payload ingestion and status snapshot projection for `PerceptionCoordinator`."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import time
from typing import Any

from core.perception.models import PerceptionFrame, ScreenOcrScope


def _ingest_structured_events(
    coord: Any,
    payload: Mapping[str, Any],
    *,
    source: str,
    game: str,
) -> None:
    raw_state = payload.get("state")
    if isinstance(raw_state, Mapping) and raw_state:
        coord.raw_buffer.ingest_state(
            raw_state,
            source=source,
            game=game,
            replace=bool(payload.get("replaceState", False)),
        )

    single_event = payload.get("event")
    if isinstance(single_event, str) and single_event.strip():
        event_data = payload.get("data")
        coord.raw_buffer.ingest_event(
            single_event.strip(),
            event_data if isinstance(event_data, Mapping) else None,
            source=source,
            game=game,
        )
    elif isinstance(single_event, Mapping):
        ev_type = str(single_event.get("type") or single_event.get("event") or "").strip()
        if ev_type:
            ev_data = single_event.get("data")
            coord.raw_buffer.ingest_event(
                ev_type,
                ev_data if isinstance(ev_data, Mapping) else single_event,
                source=source,
                game=game,
            )

    raw_events = payload.get("events")
    if isinstance(raw_events, list):
        for item in raw_events[:32]:
            if isinstance(item, Mapping):
                ev_type = str(item.get("type") or item.get("event") or "").strip()
                if ev_type:
                    ev_data = item.get("data")
                    coord.raw_buffer.ingest_event(
                        ev_type,
                        ev_data if isinstance(ev_data, Mapping) else item,
                        source=source,
                        game=game,
                    )


def ingest_perception_payload(
    coord: Any,
    payload: Mapping[str, Any],
    *,
    time_fn: Callable[[], float] = time.time,
) -> dict[str, Any]:
    """Normalize and ingest frame, OCR scope, audio state, and structured telemetry."""
    if not isinstance(payload, Mapping):
        raise ValueError("perception payload must be an object")

    if "screenShareActive" in payload and not bool(payload.get("screenShareActive")):
        coord.set_screen_share_active(False)
    if "videoCallActive" in payload and not bool(payload.get("videoCallActive")):
        coord.set_video_call_active(False)
    if "screenShareActive" in payload and bool(payload.get("screenShareActive")):
        coord.set_screen_share_active(True)
    if "videoCallActive" in payload and bool(payload.get("videoCallActive")):
        coord.set_video_call_active(True)

    source = str(payload.get("source") or "external").strip()[:64] or "external"
    audio = payload.get("screenPlaybackAudio")
    if source == "screen_share" and audio in ("unavailable", "playing", "quiet", "stopped"):
        coord._ingest_screen_audio(audio, payload.get("capturedAtMs"))
    game = str(payload.get("game") or "").strip()[:64]
    _ingest_structured_events(coord, payload, source=source, game=game)

    image_b64 = str(payload.get("imageBase64") or "").strip()
    if image_b64:
        received_at = time_fn()
        captured_at_ms = payload.get("capturedAtMs")
        captured_at = received_at
        if isinstance(captured_at_ms, (int, float)) and captured_at_ms > 0:
            captured_at = min(received_at, captured_at_ms / 1000)
        if source == "screen_share" and "screenShareActive" not in payload:
            coord.set_screen_share_active(True)
        elif source == "video_call" and "videoCallActive" not in payload:
            coord.set_video_call_active(True)
        frame = PerceptionFrame(
            image_base64=image_b64,
            mime_type=str(payload.get("mimeType") or "image/jpeg").strip()[:64],
            width=max(0, int(payload.get("width") or 0)),
            height=max(0, int(payload.get("height") or 0)),
            source=source,
            game=game,
            captured_at=captured_at,
            ocr_scope=(
                ScreenOcrScope.from_payload(payload["ocrScope"])
                if source == "screen_share" and "ocrScope" in payload else None
            ),
        )
        with coord._lock:
            if source == "screen_share":
                if coord._screen_share_active:
                    if coord._latest_screen_frame is None or captured_at >= coord._latest_screen_frame.captured_at:
                        previous_scope = coord._latest_screen_frame.ocr_scope if coord._latest_screen_frame else None
                        if (previous_scope or ScreenOcrScope()) != (frame.ocr_scope or ScreenOcrScope()):
                            coord._ocr_scope_revision += 1
                            coord._latest_ocr = (0.0, "")
                            coord._last_subtitle_monotonic = 0.0
                            coord._recent_screen_text.clear()
                            coord._last_vision_ocr_key = ""
                            coord.rp_input_cache.clear_screen_text(preserve_highlights=True)
                        coord._latest_screen_frame = frame
                        coord._ocr_wake_event.set()
                    if not payload.get("ocrOnly"):
                        if (
                            coord._latest_visual_screen_frame is None
                            or captured_at >= coord._latest_visual_screen_frame.captured_at
                        ):
                            coord._latest_visual_screen_frame = frame
                            coord._visual_frame_revision += 1
                        coord.raw_buffer.ingest_frame(frame)
            elif source == "video_call":
                if coord._video_call_active:
                    if (
                        coord._latest_visual_screen_frame is None
                        or captured_at >= coord._latest_visual_screen_frame.captured_at
                    ):
                        coord._latest_visual_screen_frame = frame
                        coord._visual_frame_revision += 1
                    coord.raw_buffer.ingest_frame(frame)
            else:
                coord.raw_buffer.ingest_frame(frame)

    if coord.raw_buffer.has_dirty():
        coord._wake_event.set()

    return coord.status_snapshot()


def build_coordinator_status_snapshot(coord: Any) -> dict[str, Any]:
    """Return thread-safe runtime status dictionary for Perception UI and bridge."""
    cfg = coord.current_config()
    with coord._lock:
        share_active = coord._screen_share_active
        video_active = coord._video_call_active
        last_error = coord._last_error
    return {
        "enabled": cfg.enabled,
        "active": share_active or video_active or cfg.enabled,
        "screenShareActive": share_active,
        "videoCallActive": video_active,
        "model": cfg.model,
        "baseUrl": cfg.base_url,
        "intervalSec": cfg.interval_sec,
        "captureIntervalSec": cfg.capture_interval_sec,
        "ocrIntervalSec": cfg.ocr_interval_sec,
        "frameMaxSide": cfg.frame_max_side,
        "diffThreshold": cfg.diff_threshold,
        "ocrEnabled": cfg.use_local_ocr,
        "screenPlaybackAudioSettings": coord.rp_input_cache.policy.screen_playback_audio_settings(),
        "reflexEnabled": cfg.reflex_enabled,
        "proactiveEnabled": cfg.proactive_enabled,
        "salienceThreshold": cfg.salience_threshold,
        "lastError": last_error,
        "rawBuffer": coord.raw_buffer.stats(),
        "rpCache": coord.rp_input_cache.to_status_dict(cfg),
    }
