"""Proactive turn gating and screen playback audio state helpers for `PerceptionCoordinator`."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
import logging
import time
from typing import Any

from ai.llm.template.integrations.localization import resolve_dynamic_locale
from ai.llm.template.perception import (
    render_proactive_turn_instruction,
    render_video_call_proactive_turn_instruction,
)
from application.perception.reflex_policy import short_reading_focus
from core.perception.cache import PROACTIVE_EVENT_MAX_AGE_SEC, PROACTIVE_TURN_INSTRUCTION
from core.perception.gatekeeper import URGENT_SCREEN_SALIENCE, ScreenPlaybackAudio
from core.perception.models import PerceptionConfig, ReflexDecision

logger = logging.getLogger(__name__)
_VIDEO_CALL_PROACTIVE_FALLBACK = (
    "[系统事件：你们正在实时视频通话，对方尚未开口说话，但上述镜头画面刚刚发生了值得你主动回应的变化。"
    "请以角色身份自然地主动说一两句话做出反应。]"
)


def ingest_screen_audio_state(
    coord: Any,
    audio: ScreenPlaybackAudio,
    captured_at_ms: Any,
    *,
    time_fn: Callable[[], float] = time.time,
) -> None:
    """Update screen playback audio activity and trigger proactive check on quiet/stopped."""
    now = time_fn()
    captured_at = (
        min(now, captured_at_ms / 1000)
        if isinstance(captured_at_ms, (int, float)) and captured_at_ms > 0
        else now
    )
    with coord._lock:
        if not coord._screen_share_active or captured_at < coord._screen_audio_at:
            return
        if audio != coord._screen_audio:
            coord._playback_stopped_at = captured_at if audio == "stopped" else 0.0
        coord._screen_audio = audio
        coord._screen_audio_at = captured_at
    if audio in ("quiet", "stopped"):
        coord._maybe_trigger_proactive(coord.current_config())


def resolve_screen_audio_for_proactive(
    coord: Any,
    *,
    time_fn: Callable[[], float] = time.time,
) -> ScreenPlaybackAudio | None:
    """Return active screen-playback audio hint, or None for non-screen sources/video calls."""
    if coord._video_call_active or not coord._screen_share_active:
        return None
    now = time_fn()
    if now - coord._screen_audio_at > 2.0:
        return "unavailable"
    max_stopped_age = max(
        PROACTIVE_EVENT_MAX_AGE_SEC,
        coord.rp_input_cache.adaptive_pacing(now=now).pending_event_max_age_sec,
    )
    if coord._screen_audio == "stopped" and now - coord._playback_stopped_at > max_stopped_age:
        return "unavailable"
    return coord._screen_audio


def maybe_trigger_proactive_turn(
    coord: Any,
    cfg: PerceptionConfig,
) -> None:
    """Evaluate RP Gatekeeper and enqueue a proactive RP turn when appropriate."""
    with coord._lock:
        if coord._capture_paused:
            return
        effective_cfg = (
            replace(cfg, enabled=True)
            if (coord._screen_share_active or coord._video_call_active) and not cfg.enabled
            else cfg
        )
        verdict = coord.gatekeeper.evaluate(
            coord.rp_input_cache,
            effective_cfg,
            chat_busy=coord._is_chat_busy(),
            screen_audio=coord._screen_audio_for_proactive(),
        )
        if coord._video_call_active or verdict.scene == "camera_call":
            proactive_instruction = (
                render_video_call_proactive_turn_instruction(
                    locale=resolve_dynamic_locale(coord._locale)
                )
                if coord._locale is not None
                else _VIDEO_CALL_PROACTIVE_FALLBACK
            )
        else:
            proactive_instruction = (
                render_proactive_turn_instruction(
                    locale=resolve_dynamic_locale(coord._locale)
                )
                if coord._locale is not None
                else PROACTIVE_TURN_INSTRUCTION
            )
        if verdict.allow and coord._enqueue_proactive_turn(proactive_instruction):
            logger.info(
                "Perception proactive reply queued (reason=%s, scene=%s, salience=%.2f)",
                verdict.reason,
                verdict.scene,
                verdict.salience,
                extra={
                    "event": "perception.proactive.queued",
                    "reason": verdict.reason,
                    "scene": verdict.scene,
                },
            )
            return
        if (
            not verdict.allow
            and coord._video_call_active
            and verdict.reason not in {"empty_cache", "stale_or_empty", "perception_disabled", "proactive_disabled"}
        ):
            logger.info(
                "Video-call proactive skipped (reason=%s, action=%s, scene=%s, salience=%.2f, threshold=%.2f)",
                verdict.reason,
                verdict.action,
                verdict.scene,
                verdict.salience,
                verdict.effective_threshold,
                extra={
                    "event": "perception.proactive.skipped",
                    "reason": verdict.reason,
                    "scene": verdict.scene,
                },
            )
        if verdict.action == "bubble_only" and verdict.candidate_summary and cfg.reflex_enabled:
            bubble_snippet = short_reading_focus(verdict.candidate_summary)
            char_name, _brief, expressions, sprite_choices, sprite_count = coord._character_prompt_metadata()
            if bubble_snippet and char_name:
                coord._maybe_fire_reflex(
                    ReflexDecision(act=True, bark=f"（{bubble_snippet}…）"),
                    character_name=char_name,
                    expressions=expressions,
                    sprite_count=sprite_count,
                    config=cfg,
                    sprite_choices=sprite_choices,
                )


def compute_proactive_turn_threshold(coord: Any) -> float | None:
    """Recheck settings when a queued proactive event reaches the chat worker."""
    with coord._lock:
        if coord._capture_paused:
            return None
        cfg = replace(coord.current_config(), enabled=coord.is_effectively_enabled())
        screen_audio = coord._screen_audio_for_proactive()
        verdict = coord.gatekeeper.evaluate(
            coord.rp_input_cache, cfg, screen_audio=screen_audio,
        )
        if not verdict.allow:
            return None
        if (
            verdict.reason == "playback_stopped"
            or (screen_audio == "stopped" and verdict.allow)
        ) and verdict.scene != "video_call":
            return 0.0
        if coord.rp_input_cache.player_busy:
            return max(cfg.salience_threshold, URGENT_SCREEN_SALIENCE)
        unanswered, since_user = coord.gatekeeper.engagement_state()
        pacing = coord.rp_input_cache.adaptive_pacing(
            cfg,
            unanswered_proactive_count=unanswered,
            seconds_since_user_reply=since_user,
        )
        if verdict.scene == "video_call":
            return max(pacing.proactive_salience_threshold, verdict.effective_threshold, 0.001)
        if verdict.effective_threshold > 0.0:
            return max(verdict.effective_threshold, 0.001)
        return max(pacing.proactive_salience_threshold, 0.001)
