"""Live screen-share / video-call channel state transitions for `PerceptionCoordinator`."""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)


def reset_live_observation_state_locked(coord: Any) -> None:
    """Reset transient visual/OCR/reflex state (caller holds `coord._lock`)."""
    coord._screen_audio = "unavailable"
    coord._screen_audio_at = 0.0
    coord._playback_stopped_at = 0.0
    coord._latest_screen_frame = None
    coord._latest_visual_screen_frame = None
    coord._previous_vision_frame = None
    coord._latest_ocr = (0.0, "")
    coord._last_subtitle_monotonic = 0.0
    coord._latest_highlight = (0.0, "")
    coord._latest_cursor_ocr = (0.0, "")
    coord._cursor_tracker.reset()
    coord._recent_screen_text.clear()
    coord._last_vision_ocr_key = ""
    coord._screen_digest = ""
    coord._screen_digest_at = 0.0
    coord._last_ocr_monotonic = 0.0
    coord._latest_frame_diff = 1.0
    coord._latest_screen_frame_diff = 1.0
    coord._user_query_refresh_until = 0.0
    coord._text_reflex_state.reset()
    coord._reflex_policy.reset()


def clear_coordinator(coord: Any) -> dict[str, Any]:
    """Drop every cached observation and start a new analysis epoch."""
    with coord._analysis_progress:
        coord.raw_buffer.clear()
        coord.rp_input_cache.clear()
        if coord._video_call_active:
            coord.rp_input_cache.set_video_call_active(True)
        coord.gatekeeper.reset()
        coord.strategy_runtime.reset(clear_pin=False)
        coord._analysis_epoch += 1
        coord._cursor_generation += 1
        reset_live_observation_state_locked(coord)
        coord._processed_revision = coord.raw_buffer.stats()["revision"]
        coord._last_infer_monotonic = 0.0
        coord._last_error = ""
        coord._analysis_progress.notify_all()
    state = coord.status_snapshot()
    coord._publish_state(state)
    return state


def set_capture_paused(coord: Any, paused: bool) -> dict[str, Any]:
    """Pause or resume screen capture; pausing drops every frame and text not yet used.

    Only an active screen share can be paused. Stopping the share, clearing the cache or
    turning reactions off are not a pause and leave this flag alone.
    """
    target = bool(paused)
    with coord._analysis_progress:
        changed = bool(coord._screen_share_active) and target != coord._capture_paused
        if changed:
            coord._capture_paused = target
            coord._last_infer_monotonic = 0.0
            if target:
                coord._screen_generation += 1
                coord._analysis_epoch += 1
                coord._cursor_generation += 1
                reset_live_observation_state_locked(coord)
                coord.raw_buffer.discard_frame("screen_share")
                coord.rp_input_cache.discard_live_window_for_pause()
                if not coord.raw_buffer.has_dirty():
                    coord._processed_revision = coord.raw_buffer.stats()["revision"]
                coord._analysis_progress.notify_all()
    if changed:
        coord._wake_event.set()
        coord._ocr_wake_event.set()
        coord._cursor_wake_event.set()
        coord._emit_state()
    return coord.status_snapshot()


def toggle_live_channel(coord: Any, channel: str, active: bool) -> dict[str, Any]:
    """Switch screen share or video call on/off; the two live channels are exclusive."""
    target_active = bool(active)
    with coord._lock:
        was_screen = coord._screen_share_active
        was_video = coord._video_call_active
        if channel == "screen_share":
            next_screen = target_active
            next_video = False if target_active else was_video
        else:
            next_video = target_active
            next_screen = False if target_active else was_screen
        changed = (next_screen != was_screen) or (next_video != was_video)
        coord._screen_share_active = next_screen
        coord._video_call_active = next_video
        if changed:
            coord._screen_generation += 1
            coord._cursor_generation += 1
            coord._capture_paused = False
            coord._share_target = None
            coord._frame_privacy.reset()
            coord._frame_privacy_status = {"blocked": False, "reason": "", "maskedRegions": 0}
            reset_live_observation_state_locked(coord)
            if was_video and not next_video:
                coord.rp_input_cache.set_video_call_active(False)
                coord.raw_buffer.discard_frame("video_call")
            if was_screen and not next_screen:
                coord.raw_buffer.discard_frame("screen_share")
            if target_active:
                coord.rp_input_cache.reset_working_window_preserving_episodes()
                coord.rp_input_cache.set_video_call_active(channel == "video_call")
                coord._warned_unreachable = False
                coord._service_unreachable = False
                coord._last_infer_monotonic = 0.0
            else:
                coord.rp_input_cache.archive_live_window_for_pause()
                if not coord.raw_buffer.has_dirty():
                    coord._processed_revision = coord.raw_buffer.stats()["revision"]
                    coord._analysis_progress.notify_all()
    if changed:
        coord._wake_event.set()
        coord._ocr_wake_event.set()
        coord._cursor_wake_event.set()
        coord._emit_state()
    return coord.status_snapshot()


def apply_privacy_settings_change(
    coord: Any,
    *,
    exclusions_changed: bool = True,
    cursor_reading_changed: bool = False,
) -> dict[str, Any]:
    """Invalidate pending `screen_share` work after privacy rules change and resample if active."""
    should_resample = False
    wake_workers = False
    with coord._analysis_progress:
        if exclusions_changed:
            coord._frame_privacy.reset()
            coord._frame_privacy_status = {"blocked": False, "reason": "", "maskedRegions": 0}
            coord.raw_buffer.discard_frame("screen_share")
            if coord._screen_share_active:
                coord._screen_generation += 1
                coord._analysis_epoch += 1
                coord._cursor_generation += 1
                coord._latest_screen_frame = None
                coord._latest_visual_screen_frame = None
                coord._previous_vision_frame = None
                coord._cursor_tracker.reset()
                coord._last_infer_monotonic = 0.0
                should_resample = not coord._capture_paused
                wake_workers = True
            if not coord.raw_buffer.has_dirty():
                coord._processed_revision = coord.raw_buffer.stats()["revision"]
            coord._analysis_progress.notify_all()
        elif cursor_reading_changed:
            coord._cursor_generation += 1
            coord._cursor_tracker.reset()
            if coord._screen_share_active:
                wake_workers = True
    if wake_workers:
        coord._wake_event.set()
        coord._ocr_wake_event.set()
        coord._cursor_wake_event.set()
    if should_resample:
        requester = getattr(coord, "_request_fresh_capture", None)
        if callable(requester):
            try:
                requester("privacy_rules_changed")
            except Exception:
                logger.debug("privacy-change fresh capture request failed", exc_info=True)
    coord._emit_state()
    return coord.status_snapshot()
