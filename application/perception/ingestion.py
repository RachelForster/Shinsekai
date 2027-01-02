"""Payload ingestion and status snapshot projection for `PerceptionCoordinator`."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import time
from typing import Any

from application.perception.privacy.capture_privacy import ShareTarget
from application.perception.strategy_wiring import plan_frame_ingestion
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


def _apply_frame_privacy(coord: Any, image_b64: str, *, rules: tuple[str, ...] | None = None) -> str:
    """Mask or drop a screen-share frame per the excluded windows; returns "" to drop it."""
    with coord._lock:
        target = coord._share_target
    active_rules = coord.privacy_settings().excluded_windows if rules is None else rules
    verdict = coord._frame_privacy.filter(
        image_b64, target=target, rules=active_rules
    )
    status = {"blocked": verdict.image_base64 is None, "reason": verdict.reason, "maskedRegions": verdict.masked}
    with coord._lock:
        changed = status != coord._frame_privacy_status
        coord._frame_privacy_status = status
    if changed:
        coord._emit_state()
    return verdict.image_base64 or ""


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
    if "pinnedScene" in payload or "sceneMode" in payload:
        raw_scene = payload.get("pinnedScene") if "pinnedScene" in payload else payload.get("sceneMode")
        coord.set_pinned_scene(None if raw_scene is None else str(raw_scene))

    source = str(payload.get("source") or "external").strip()[:64] or "external"
    share_target = ShareTarget.from_payload(payload) if source == "screen_share" else None
    if share_target is not None:
        with coord._lock:
            if coord._screen_share_active:
                coord._share_target = share_target
    if source == "screen_share" and "capturePaused" in payload:
        coord.set_capture_paused(payload.get("capturePaused") is True)
    with coord._lock:
        paused = source == "screen_share" and coord._capture_paused
    if paused:
        return coord.status_snapshot()  # nothing from a paused share is kept: frames, audio or events
    audio = payload.get("screenPlaybackAudio")
    if source == "screen_share" and audio in ("unavailable", "playing", "quiet", "stopped"):
        coord._ingest_screen_audio(audio, payload.get("capturedAtMs"))
    game = str(payload.get("game") or "").strip()[:64]
    has_telemetry = bool(
        (isinstance(payload.get("state"), Mapping) and payload.get("state"))
        or payload.get("event")
        or payload.get("events")
    )
    if has_telemetry:
        with coord._lock:
            in_video_call = coord._video_call_active or source == "video_call"
            share_active = coord._screen_share_active
        if not in_video_call:
            if game and not share_active and not coord.strategy_runtime.pinned_scene:
                coord.rp_input_cache.set_active_game_hint(game)
            telemetry_plan = plan_frame_ingestion(
                coord,
                source=source,
                frame_diff=0.0,
                has_new_subtitle=False,
                ocr_enabled=False,
                is_user_query=bool(payload.get("forUserQuery")),
                now_mono=time.monotonic(),
                now_wall=time_fn(),
                admission_mode=True,
            )
            if telemetry_plan.accept_game_events:
                _ingest_structured_events(coord, payload, source=source, game=game)

    image_b64 = str(payload.get("imageBase64") or "").strip()
    was_screen_active = False
    pre_privacy_scope: tuple[int, int] | None = None
    checked_rules: tuple[str, ...] | None = None
    if image_b64 and source == "screen_share":
        with coord._lock:
            was_screen_active = coord._screen_share_active
            pre_privacy_scope = (coord._screen_generation, coord._analysis_epoch)
            checked_rules = coord.privacy_settings().excluded_windows
        image_b64 = _apply_frame_privacy(coord, image_b64, rules=checked_rules)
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
            if source == "screen_share" and (
                coord._capture_paused
                or (
                    was_screen_active
                    and pre_privacy_scope is not None
                    and pre_privacy_scope != (coord._screen_generation, coord._analysis_epoch)
                )
                or (
                    checked_rules is not None
                    and coord.privacy_settings().excluded_windows != checked_rules
                )
            ):
                return coord.status_snapshot()
            now_mono = time.monotonic()
            is_user_query = bool(payload.get("forUserQuery")) or coord.is_user_query_refresh_active(now_mono=now_mono)
            raw_diff = payload.get("frameDiff")
            if isinstance(raw_diff, (int, float)) and not isinstance(raw_diff, bool):
                frame_diff = max(0.0, min(1.0, float(raw_diff)))
            else:
                prev_for_diff = coord._latest_visual_screen_frame or coord._latest_screen_frame
                frame_diff = (
                    0.0
                    if prev_for_diff is not None and prev_for_diff.image_base64 == image_b64
                    else 1.0
                )
            cfg = coord.current_config()
            ingestion_plan = plan_frame_ingestion(
                coord,
                source=source,
                frame_diff=frame_diff,
                has_new_subtitle=False,
                ocr_enabled=cfg.use_local_ocr,
                is_user_query=is_user_query,
                now_mono=now_mono,
                now_wall=received_at,
                admission_mode=True,
            )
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
                        coord._latest_screen_frame_diff = frame_diff
                        if ingestion_plan.run_ocr or cfg.use_local_ocr:
                            coord._ocr_wake_event.set()
                    if not payload.get("ocrOnly"):
                        if (
                            coord._latest_visual_screen_frame is None
                            or captured_at >= coord._latest_visual_screen_frame.captured_at
                        ):
                            coord._latest_visual_screen_frame = frame
                            coord._visual_frame_revision += 1
                            coord._latest_frame_diff = frame_diff
                        if ingestion_plan.run_vlm or coord._last_infer_monotonic <= 0.0:
                            coord.raw_buffer.ingest_frame(frame)
            elif source == "video_call":
                if coord._video_call_active:
                    if (
                        coord._latest_visual_screen_frame is None
                        or captured_at >= coord._latest_visual_screen_frame.captured_at
                    ):
                        coord._latest_visual_screen_frame = frame
                        coord._visual_frame_revision += 1
                        coord._latest_frame_diff = frame_diff
                    if ingestion_plan.run_vlm or coord._last_infer_monotonic <= 0.0:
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
        service_unreachable = coord._service_unreachable and (share_active or video_active)
        frame_privacy = dict(coord._frame_privacy_status)
        capture_paused = coord._capture_paused
    return {
        "enabled": cfg.enabled,
        "active": share_active or video_active or cfg.enabled,
        "screenShareActive": share_active,
        "capturePaused": capture_paused,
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
        "serviceUnreachable": service_unreachable,
        "framePrivacy": frame_privacy,
        "rawBuffer": coord.raw_buffer.stats(),
        "rpCache": coord.rp_input_cache.to_status_dict(cfg),
        "strategy": coord.strategy_runtime.status_dict(),
    }
