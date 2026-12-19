"""Main visual/telemetry decision loop for `PerceptionCoordinator`."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
import logging
import time
from typing import Any

from ai.llm.template.integrations.localization import resolve_dynamic_locale
from ai.llm.template.perception import render_focus_guidance_hint
from ai.perception.decision_client import PerceptionInferenceError
from ai.perception.parser import InvalidPerceptionDecision
from application.perception.privacy.log_redaction import text_fingerprint
from application.perception.reflex_policy import comparison_text, observation_bark
from application.perception.strategy_wiring import (
    effective_vlm_interval_sec,
    resolve_coordinator_bundle,
    resolve_effective_vlm_plan,
)
from core.perception.models import PerceptionDigestResult, ReflexDecision
from core.perception.pacing import AdaptivePacingProfile

logger = logging.getLogger(__name__)


def run_decision_loop(
    coord: Any,
    *,
    time_fn: Callable[[], float] = time.time,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> None:
    """Consume buffered snapshots, invoke local VLM, emit reflexes, and update cache."""
    wake_timeout = 1.0
    while not coord._stop_event.is_set():
        coord._wake_event.wait(timeout=wake_timeout)
        coord._wake_event.clear()
        wake_timeout = 1.0
        if coord._stop_event.is_set():
            break

        cfg = coord.current_config()
        if coord._capture_paused:
            continue  # no inference, summaries or proactive turns while capture is paused
        if not (cfg.enabled or coord._screen_share_active or coord._video_call_active):
            coord._maybe_schedule_cloud_summary()
            continue

        if not coord.raw_buffer.has_dirty():
            coord._maybe_trigger_proactive(cfg)
            coord._maybe_run_idle_maintenance(cfg)
            continue

        with coord._lock:
            now_mono_loop = monotonic_fn()
            is_user_query_refresh = coord.is_user_query_refresh_active(now_mono=now_mono_loop)
            _mode_res, active_bundle = resolve_coordinator_bundle(
                coord, now_wall=time_fn(), now_mono=now_mono_loop,
            )
            eff_interval = effective_vlm_interval_sec(
                active_bundle, cfg, is_user_query=is_user_query_refresh,
            )
            remaining = coord._last_infer_monotonic + eff_interval - now_mono_loop
            if coord._last_infer_monotonic > 0.0 and remaining > 0.0:
                wake_timeout = min(1.0, remaining)
                continue
            epoch = coord._analysis_epoch
            screen_generation = coord._screen_generation
            visual_frame_revision = coord._visual_frame_revision
            latest_frame_diff = coord._latest_frame_diff
            snapshot = coord.raw_buffer.drain_snapshot()
        if snapshot.is_empty:
            continue

        char_name, char_brief, expressions, sprite_choices, sprite_count = coord._character_prompt_metadata()
        displayed_reflex: ReflexDecision | None = None
        frame = snapshot.frame
        live_screen = frame is not None and frame.source == "screen_share"
        live_video_call = frame is not None and frame.source == "video_call"
        live_visual = live_screen or live_video_call
        frame_max_age = max(3.0, min(8.0, cfg.interval_sec * 2 + 1.0))

        def visual_session_current() -> bool:
            if live_video_call:
                return (
                    coord._video_call_active
                    and screen_generation == coord._screen_generation
                    and frame is not None
                )
            return (
                coord._screen_share_active
                and screen_generation == coord._screen_generation
                and frame is not None
            )

        def visual_frame_fresh() -> bool:
            return (
                visual_session_current()
                and frame is not None
                and time_fn() - frame.captured_at <= frame_max_age
            )

        def visual_frame_unreplaced() -> bool:
            return (
                visual_session_current()
                and visual_frame_revision == coord._visual_frame_revision
            )

        def visual_result_current() -> bool:
            return visual_frame_fresh() or visual_frame_unreplaced()

        def on_reflex(
            reflex: ReflexDecision,
            *,
            fallback_bark: str = "",
            pacing: AdaptivePacingProfile | None = None,
        ) -> None:
            nonlocal displayed_reflex
            with coord._lock:
                if epoch != coord._analysis_epoch or coord._stop_event.is_set():
                    return
                if live_visual and not visual_result_current():
                    return
            displayed_reflex = coord._maybe_fire_reflex(
                reflex,
                character_name=char_name,
                expressions=expressions,
                sprite_count=sprite_count,
                config=cfg,
                sprite_choices=sprite_choices,
                fallback_bark=fallback_bark,
                reflex_cooldown_sec=pacing.reflex_cooldown_sec if pacing is not None else None,
                ambient_cooldown_sec=(
                    pacing.ambient_reflex_cooldown_sec if pacing is not None else None
                ),
                allow_ambient=pacing.allow_ambient_reflex if pacing is not None else True,
            )

        def on_early_reflex(reflex: ReflexDecision) -> None:
            if comparison_text(reflex.bark):
                on_reflex(reflex, pacing=coord._pacing_for_decision(cfg))

        try:
            previous_frame = None
            ocr_scope_revision = None
            screen_text = ""
            previous_screen_text = ""
            screen_text_changed = False
            scene_anchor = ""
            recent_subtitles: list[str] = []
            voice_style = ""
            with coord._lock:
                video_call_active = coord._video_call_active
                if live_visual and not visual_frame_fresh():
                    snapshot = replace(snapshot, frame=None)
                    live_screen = False
                    live_video_call = False
                    live_visual = False
                    frame = None
                    if snapshot.is_empty:
                        continue
                if video_call_active and (frame is None or frame.source != "video_call"):
                    continue
                if live_visual:
                    ocr_scope_revision = coord._ocr_scope_revision
                    if (
                        live_screen
                        and frame is not None
                        and coord._latest_screen_frame is not None
                        and frame.ocr_scope != coord._latest_screen_frame.ocr_scope
                    ):
                        snapshot = replace(
                            snapshot,
                            frame=replace(frame, ocr_scope=coord._latest_screen_frame.ocr_scope),
                        )
                    previous_digest = coord._screen_digest if time_fn() - coord._screen_digest_at < 8.0 else ""
                    scene_anchor = coord.rp_input_cache.scene_anchor
                    recent_subtitles = (
                        coord.rp_input_cache.recent_subtitles(limit=4) if live_screen else []
                    )
                    if char_brief:
                        get_cached_style = getattr(coord.decision_client, "get_cached_voice_style", None)
                        if callable(get_cached_style):
                            voice_style = get_cached_style(char_name, char_brief) or ""
                    earlier = coord._previous_vision_frame
                    if (
                        earlier
                        and frame is not None
                        and earlier.source == frame.source
                        and 0 < frame.captured_at - earlier.captured_at <= max(8.0, cfg.interval_sec * 2)
                    ):
                        previous_frame = earlier
                    if live_screen and frame is not None:
                        hl_at, hl_text = coord._latest_highlight
                        ocr_at, sub_text = coord._latest_ocr
                        cur_at, cur_text = coord._latest_cursor_ocr
                        now_wall = time_fn()
                        if comparison_text(hl_text) and 0 <= now_wall - hl_at <= max(6.0, cfg.interval_sec * 3):
                            screen_text = hl_text
                            screen_text_changed = comparison_text(hl_text) != coord._last_vision_ocr_key
                        elif cfg.use_local_ocr and 0 <= frame.captured_at - ocr_at <= max(2.0, cfg.ocr_interval_sec * 2) and comparison_text(sub_text):
                            screen_text = sub_text
                            key = comparison_text(sub_text)
                            screen_text_changed = key != coord._last_vision_ocr_key
                            if screen_text_changed and len(coord._recent_screen_text) == 2:
                                previous_at, previous_text = coord._recent_screen_text[0]
                                if 0 <= ocr_at - previous_at <= max(4.0, cfg.ocr_interval_sec * 2):
                                    previous_screen_text = previous_text
                        elif cfg.use_local_ocr and comparison_text(cur_text) and 0 <= now_wall - cur_at <= max(5.0, cfg.interval_sec * 2):
                            screen_text = cur_text
                            screen_text_changed = comparison_text(cur_text) != coord._last_vision_ocr_key
                else:
                    previous_digest = coord.rp_input_cache.current_digest
                now = monotonic_fn()
                recent_barks = coord._reflex_policy.recent_spoken_barks(char_name, now=now)
                focus_hint = coord.rp_input_cache.policy.focus_hint
            slide_threshold = float(getattr(active_bundle.ingestion, "slide_diff_threshold", 0.22) or 0.22)
            page_changed = (
                previous_frame is None
                or latest_frame_diff >= slide_threshold
                or (screen_text_changed and active_bundle.ingestion.strategy_id != "text_dominant")
            )
            vlm_strategy, vlm_plan = resolve_effective_vlm_plan(
                active_bundle,
                cfg,
                has_frame=snapshot.frame is not None,
                has_telemetry=bool(snapshot.states or snapshot.events),
                frame_source=frame.source if frame is not None else "telemetry",
                page_changed=page_changed,
                is_user_query=is_user_query_refresh,
            )
            if not vlm_plan.should_invoke:
                logger.debug(
                    "Skipping VLM call per S3 strategy (strategy=%s, reason=%s)",
                    vlm_strategy.strategy_id,
                    vlm_plan.reason,
                )
                continue
            with coord._lock:
                coord._last_infer_monotonic = monotonic_fn()
                if live_visual and frame is not None:
                    coord._previous_vision_frame = frame
            decide_kwargs: dict[str, Any] = {
                "previous_digest": previous_digest,
                "character_name": char_name,
                "character_brief": char_brief,
                "voice_style": voice_style,
                "scene_anchor": scene_anchor,
                "recent_subtitles": recent_subtitles,
                "recent_barks": recent_barks,
                "sprite_choices": sprite_choices if vlm_plan.include_sprite_choices else {},
                "previous_frame": previous_frame,
                "screen_text": screen_text,
                "previous_screen_text": previous_screen_text,
                "screen_text_changed": screen_text_changed,
                "retry_unreadable": not live_visual,
                "on_early_reflex": (
                    None
                    if (live_visual or not vlm_plan.include_reflex_instructions)
                    else on_early_reflex
                ),
                "vlm_strategy": vlm_strategy,
                "vlm_plan": vlm_plan,
            }
            if focus_hint:
                decide_kwargs["reaction_guidance"] = render_focus_guidance_hint(
                    focus_hint,
                    locale=resolve_dynamic_locale(coord._locale),
                )
            decision_snapshot = snapshot
            if live_video_call and frame is not None:
                # Isolate live camera calls from retained plugin/game states and events.
                decision_snapshot = replace(snapshot, states={}, events=(), frame=replace(frame, game=""))
            result: PerceptionDigestResult = coord.decision_client.decide(decision_snapshot, cfg, **decide_kwargs)
        except Exception as exc:
            err_text = str(exc)
            with coord._lock:
                if epoch != coord._analysis_epoch or (
                    live_visual and (
                        not visual_result_current()
                        or (live_screen and ocr_scope_revision != coord._ocr_scope_revision)
                    )
                ):
                    continue
                if live_visual and isinstance(exc, InvalidPerceptionDecision):
                    logger.debug("Skipping unreadable live visual frame: %s", exc)
                    continue
                coord._last_error = err_text[:300]
                should_warn = not coord._warned_unreachable
                coord._warned_unreachable = True
            if should_warn:
                logger.warning("perception inference failed: %s", exc)
                if isinstance(exc, InvalidPerceptionDecision):
                    message = "这帧没有可用的识别结果，继续采样。"
                elif isinstance(exc, PerceptionInferenceError):
                    message = f"视觉推理失败：{err_text[:160]}"
                else:
                    message = f"视觉请求失败：{err_text[:160]}"
                coord._notify_once(message)
            coord._emit_state()
            continue

        else:
            if live_video_call:
                result = replace(result, scene="camera_call", player_busy=False, game="")
            log_fn = logger.info if (live_video_call or bool(result.digest)) else logger.debug
            log_fn(
                "Perception decision (source=%s, scene=%s, importance=%s, salience=%.2f, change=%s, latency_ms=%.0f, sprite_id=%s, bark=%s, digest=%s)",
                frame.source if frame else "game_event",
                result.scene or "auto",
                result.importance or "-",
                result.salience,
                result.visual_change or "",
                result.latency_ms,
                result.reflex.sprite_id,
                text_fingerprint(result.reflex.bark),
                text_fingerprint(result.digest),
                extra={
                    "event": "perception.reflex.decision",
                    "scene": result.scene or "auto",
                    "importance": result.importance,
                    "salience": round(result.salience, 3),
                },
            )
            with coord._lock:
                if epoch != coord._analysis_epoch or coord._stop_event.is_set() or (
                    live_visual and (
                        not visual_result_current()
                        or (live_screen and ocr_scope_revision != coord._ocr_scope_revision)
                    )
                ):
                    continue
                coord._server_verified = True
                now_mono = monotonic_fn()
                observed_at = frame.captured_at if frame else max(
                    (event.timestamp for event in snapshot.events), default=result.created_at,
                )
                decision_pacing = coord._pacing_for_decision(cfg, result, now_wall=observed_at)
                if live_visual:
                    if live_screen and screen_text_changed:
                        coord._last_vision_ocr_key = comparison_text(screen_text)
                    scene = comparison_text(result.digest)
                    if scene and scene == comparison_text(coord._screen_digest):
                        result = replace(result, digest=coord._screen_digest)
                    reflex = coord._reflex_policy.refine_for_context(
                        result,
                        live_screen=live_screen,
                        screen_text=screen_text,
                        screen_text_changed=screen_text_changed,
                        config=cfg,
                        now=now_mono,
                        reflex_cooldown_sec=decision_pacing.reflex_cooldown_sec,
                        ambient_cooldown_sec=decision_pacing.ambient_reflex_cooldown_sec,
                        allow_ambient=decision_pacing.allow_ambient_reflex,
                    )
                    if reflex.act:
                        on_reflex(
                            reflex,
                            fallback_bark=(
                                observation_bark(
                                    result,
                                    fresh_screen_text=screen_text if (live_screen and screen_text_changed) else "",
                                )
                                if live_screen
                                else ""
                            ),
                            pacing=decision_pacing,
                        )
                elif displayed_reflex is None and result.reflex.act:
                    reflex = coord._reflex_policy.refine_for_context(
                        result,
                        live_screen=False,
                        screen_text=screen_text,
                        screen_text_changed=False,
                        config=cfg,
                        now=now_mono,
                        reflex_cooldown_sec=decision_pacing.reflex_cooldown_sec,
                        ambient_cooldown_sec=decision_pacing.ambient_reflex_cooldown_sec,
                        allow_ambient=decision_pacing.allow_ambient_reflex,
                    )
                    if reflex.act:
                        on_reflex(
                            reflex,
                            fallback_bark=observation_bark(result, fresh_screen_text=""),
                            pacing=decision_pacing,
                        )
                coord._last_error = ""
                coord._warned_unreachable = False
                if live_visual and result.digest:
                    coord._screen_digest = result.digest
                    coord._screen_digest_at = observed_at
                coord.rp_input_cache.record_decision(
                    replace(result, reflex=displayed_reflex or ReflexDecision(), created_at=observed_at),
                    proactive_threshold=decision_pacing.proactive_salience_threshold,
                )
                if is_user_query_refresh:
                    coord._user_query_refresh_until = 0.0
                resolve_coordinator_bundle(coord, now_wall=observed_at, now_mono=now_mono)
        finally:
            with coord._analysis_progress:
                coord._processed_revision = max(coord._processed_revision, snapshot.revision)
                coord._analysis_progress.notify_all()

        coord._emit_state()
        coord._maybe_trigger_proactive(cfg)
        coord._maybe_run_idle_maintenance(cfg)
