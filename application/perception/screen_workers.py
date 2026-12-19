"""Background OCR, cursor-reading, and Cloud summary workers for `PerceptionCoordinator`."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import replace
import logging
import threading
import time
from typing import Any

from ai.perception.cloud_summary import summarize_vision_window
from ai.perception.decision_client import PerceptionDecisionClient
from application.perception.cursor_reader import CursorObservation
from application.perception.privacy.cursor_scope import ScopedCursorProbe
from application.perception.reflex_policy import comparison_text, short_reading_focus
from application.perception.strategy_wiring import plan_frame_ingestion
from application.perception.text_reflex_worker import maybe_schedule_text_micro_reflex
from core.perception.models import PerceptionConfig, ReflexDecision, ScreenOcrScope

logger = logging.getLogger(__name__)


def run_ocr_loop(
    coord: Any,
    *,
    time_fn: Callable[[], float] = time.time,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> None:
    """Continuously run screen OCR while live screen sharing is active."""
    previous_frame = None
    previous_scope = None
    last_run = 0.0
    last_cost = 0.0
    wake_timeout = 1.0
    warned = False
    while not coord._stop_event.is_set():
        coord._ocr_wake_event.wait(timeout=wake_timeout)
        coord._ocr_wake_event.clear()
        wake_timeout = 1.0
        if coord._stop_event.is_set():
            break
        cfg = coord.current_config()
        if not cfg.use_local_ocr:
            continue
        ocr_policy = coord.rp_input_cache.policy.ocr
        with coord._lock:
            scope = coord._screen_generation, coord._analysis_epoch, coord._ocr_scope_revision
            if scope != previous_scope:
                previous_scope, previous_frame, last_run, last_cost, warned = scope, None, 0.0, 0.0, False
            frame = coord._latest_screen_frame
            frame_diff = float(getattr(coord, "_latest_screen_frame_diff", 0.0))
            # A full page takes seconds to read, and a still screen sends no newer frame meanwhile.
            max_frame_age = max(
                ocr_policy.frame_max_age_floor_sec,
                cfg.ocr_interval_sec * 2,
                last_cost * ocr_policy.frame_age_cost_multiplier,
            )
            if (
                not coord._screen_share_active
                or coord._capture_paused
                or frame is None
                or frame is previous_frame
                or time_fn() - frame.captured_at > max_frame_age
            ):
                continue
        pace = cfg.ocr_interval_sec
        if not coord.is_user_query_refresh_active(now_mono=monotonic_fn()):
            pace = max(pace, min(ocr_policy.max_pace_sec, last_cost * ocr_policy.pace_cost_multiplier))
        delay = last_run + pace - monotonic_fn()
        if delay > 0:
            wake_timeout = delay
            continue
        ocr_plan = plan_frame_ingestion(
            coord,
            source=frame.source,
            frame_diff=frame_diff,
            has_new_subtitle=False,
            ocr_enabled=cfg.use_local_ocr,
            is_user_query=coord.is_user_query_refresh_active(now_mono=monotonic_fn()),
            now_mono=monotonic_fn(),
            now_wall=time_fn(),
            admission_mode=True,
        )
        if not ocr_plan.run_ocr:
            continue
        effective_frame = frame
        planned_mode = ocr_plan.ocr_scope_mode
        current_scope = frame.ocr_scope
        current_mode = current_scope.mode if current_scope is not None else ""
        if current_mode == "auto" and planned_mode != "full":
            planned_mode = "auto"  # the recognized text itself decides between a page and subtitles
        if current_mode not in ("region", "full", planned_mode):
            effective_frame = replace(frame, ocr_scope=ScreenOcrScope(mode=planned_mode))
        previous_frame = frame
        last_run = monotonic_fn()
        with coord._lock:
            coord._last_ocr_monotonic = last_run
        try:
            text = coord.decision_client.read_screen_text(effective_frame, cfg)
        except Exception as exc:
            if not warned:
                logger.warning("screen OCR failed: %s", exc)
                warned = True
            last_cost = max(0.0, monotonic_fn() - last_run)
            continue
        warned = False
        last_cost = max(0.0, monotonic_fn() - last_run)
        page = text if ocr_policy.is_page_text(text) else ""
        if page:
            text = ""  # subtitle-only paths (bubbles, scene votes, the vision prompt) skip page text
        with coord._lock:
            if (
                scope != (coord._screen_generation, coord._analysis_epoch, coord._ocr_scope_revision)
                or coord._stop_event.is_set()
                or not coord.current_config().use_local_ocr
                or time_fn() - frame.captured_at > (ocr_policy.page_result_max_age_sec if page else max_frame_age)
            ):
                continue
            had_subtitle = bool(comparison_text(coord._latest_ocr[1]))
            coord._latest_ocr = (frame.captured_at, text)
            key = comparison_text(text)
            if key or had_subtitle:
                coord._last_subtitle_monotonic = monotonic_fn()
            if key:
                sample = (frame.captured_at, text)
                if (
                    coord._recent_screen_text
                    and comparison_text(coord._recent_screen_text[-1][1]) == key
                ):
                    coord._recent_screen_text[-1] = sample
                else:
                    coord._recent_screen_text.append(sample)
                    latest = coord._latest_screen_frame
                    if latest and 0 <= latest.captured_at - frame.captured_at <= max(2.0, cfg.ocr_interval_sec * 2):
                        sub_wake_plan = plan_frame_ingestion(
                            coord,
                            source=latest.source,
                            frame_diff=0.0,
                            has_new_subtitle=True,
                            ocr_enabled=cfg.use_local_ocr,
                            is_user_query=coord.is_user_query_refresh_active(now_mono=monotonic_fn()),
                            now_mono=monotonic_fn(),
                            now_wall=time_fn(),
                            admission_mode=True,
                        )
                        if sub_wake_plan.run_vlm:
                            coord.raw_buffer.ingest_frame(latest)
                            coord._wake_event.set()
            if page:
                coord.rp_input_cache.record_screen_text(page, captured_at=frame.captured_at, source="page")
            else:
                coord.rp_input_cache.record_screen_text(text, captured_at=frame.captured_at)
        if key:
            maybe_schedule_text_micro_reflex(
                coord,
                cfg,
                time_fn=time_fn,
                monotonic_fn=monotonic_fn,
            )


def step_cursor_once(
    coord: Any,
    *,
    now_mono: float | None = None,
    now_wall: float | None = None,
    time_fn: Callable[[], float] = time.time,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> CursorObservation | None:
    """Run one `highlight > subtitle > cursor` tick and commit recognized reading focus."""
    probe = coord._cursor_probe
    if probe is None:
        return None
    mono = monotonic_fn() if now_mono is None else float(now_mono)
    wall = time_fn() if now_wall is None else float(now_wall)
    with coord._lock:
        if coord._stop_event.is_set() or not coord._screen_share_active or coord._capture_paused:
            return None
        scope = (coord._screen_generation, coord._analysis_epoch, coord._cursor_generation)
        subtitles_active = coord._are_subtitles_active_locked(mono)
        policy = coord.rp_input_cache.policy
        share_target = coord._share_target

    privacy = coord.privacy_settings()
    if not privacy.cursor_reading_enabled:
        return None
    scoped_probe = ScopedCursorProbe(
        probe, target=share_target, inventory=coord._window_inventory, rules=privacy.excluded_windows
    )
    cfg = coord.current_config()
    try:
        sample = probe.sample()
        obs = coord._cursor_tracker.step(
            sample=sample,
            probe=scoped_probe,
            ocr_fn=lambda patch_frame: coord.decision_client.read_screen_text(patch_frame, cfg),
            use_local_ocr=cfg.use_local_ocr,
            subtitles_active=subtitles_active,
            policy=policy,
            ocr_interval_sec=cfg.ocr_interval_sec,
            now_mono=mono,
            now_wall=wall,
        )
    except Exception:
        logger.debug("cursor text probe failed", exc_info=True)
        return None
    if obs is None:
        return None

    with coord._lock:
        if (
            coord._stop_event.is_set()
            or not coord._screen_share_active
            or coord._capture_paused
            or not coord.privacy_settings().cursor_reading_enabled
            or scope != (coord._screen_generation, coord._analysis_epoch, coord._cursor_generation)
        ):
            return None
        check_mono = monotonic_fn() if now_mono is None else mono
        if obs.source == "cursor" and coord._are_subtitles_active_locked(check_mono):
            return None
        if obs.source == "highlight":
            changed = coord.rp_input_cache.record_highlighted_text(
                obs.text,
                captured_at=obs.captured_at,
            )
            coord._latest_highlight = (obs.captured_at, obs.text)
        else:
            changed = coord.rp_input_cache.record_cursor_text(
                obs.text,
                captured_at=obs.captured_at,
            )
            coord._latest_cursor_ocr = (obs.captured_at, obs.text)

    if changed:
        reading = short_reading_focus(obs.text)
        if reading and (obs.source == "highlight" or not coord.rp_input_cache.player_busy):
            char_name, _brief, expressions, sprite_choices, sprite_count = coord._character_prompt_metadata()
            effective_cfg = (
                replace(cfg, reflex_cooldown_sec=min(3.5, cfg.reflex_cooldown_sec))
                if obs.source == "highlight"
                else cfg
            )
            coord._maybe_fire_reflex(
                ReflexDecision(act=True, bark=f"（正在读：{reading}）"),
                character_name=char_name,
                expressions=expressions,
                sprite_count=sprite_count,
                config=effective_cfg,
                sprite_choices=sprite_choices,
                now_mono=mono,
            )
        coord._emit_state()
        if obs.source == "highlight":
            coord._maybe_trigger_proactive(cfg)
    return obs


def run_cursor_loop(coord: Any) -> None:
    """Continuously poll cursor/selection OCR while screen share is active."""
    probe = coord._cursor_probe
    if probe is None:
        return
    try:
        probe.prepare_thread()
    except Exception:
        logger.debug("cursor probe thread init failed", exc_info=True)
    while not coord._stop_event.is_set():
        with coord._lock:
            active = coord._screen_share_active and not coord._capture_paused
        if not active:
            coord._cursor_wake_event.wait(timeout=1.0)
            coord._cursor_wake_event.clear()
            continue
        coord.step_cursor_once()
        coord._stop_event.wait(timeout=0.05)


def execute_summary_job(
    coord: Any,
    job: Mapping[str, Any],
    epoch: int,
) -> bool:
    """Run one Cloud LLM episodic summarization job and commit guidance back into cache."""
    batch = list(job.get("batch") or ())
    if not batch:
        return False
    result = summarize_vision_window(
        job,
        cloud_complete=coord._cloud_complete,
        locale=coord._locale,
    )
    with coord._lock:
        if epoch != coord._analysis_epoch or coord._stop_event.is_set():
            return False
        coord.rp_input_cache.commit_summary_job(
            minute_summary=result.minute_summary,
            overall_summary=result.overall_summary,
            start_ts=batch[0][0],
            end_ts=batch[-1][0],
            mood=result.mood,
            guidance=result.guidance,
        )
    coord._emit_state()
    return True


def run_due_cloud_summary(
    coord: Any,
    *,
    now: float | None = None,
    force: bool = False,
) -> bool:
    """Synchronously execute a due 2-minute Cloud LLM summary job if available."""
    with coord._lock:
        if coord._stop_event.is_set():
            return False
        epoch = coord._analysis_epoch
        job = coord.rp_input_cache.prepare_summary_job(now=now, force=force)
    if job is None:
        return False
    return execute_summary_job(coord, job, epoch)


def maybe_schedule_cloud_summary(
    coord: Any,
    *,
    time_fn: Callable[[], float] = time.time,
) -> None:
    """Launch out-of-band Cloud LLM summarization when a 2-minute window is due."""
    with coord._lock:
        if coord._stop_event.is_set():
            return
        if coord._summary_worker is not None and coord._summary_worker.is_alive():
            return
        epoch = coord._analysis_epoch
        job = coord.rp_input_cache.prepare_summary_job(now=time_fn())
        if job is None:
            return
        worker = threading.Thread(
            target=execute_summary_job,
            args=(coord, job, epoch),
            name="shinsekai-perception-cloud-summary",
            daemon=True,
        )
        coord._summary_worker = worker
    worker.start()


def maybe_run_idle_maintenance(coord: Any, cfg: PerceptionConfig) -> None:
    """Run one-off voice style extraction when idle, and schedule Cloud LLM summaries."""
    coord._maybe_schedule_cloud_summary()
    if coord.raw_buffer.has_dirty() or coord._stop_event.is_set():
        return
    custom_client = type(coord.decision_client) is not PerceptionDecisionClient
    can_query_llm = coord._server_verified or custom_client

    if (coord._screen_share_active or coord._video_call_active) and can_query_llm:
        char_name, char_brief, *_ = coord._character_prompt_metadata()
        if char_brief:
            get_cached = getattr(coord.decision_client, "get_cached_voice_style", None)
            extract_fn = getattr(coord.decision_client, "extract_voice_style", None)
            attempt_key = (char_name, char_brief[:160])
            if (
                callable(get_cached)
                and callable(extract_fn)
                and attempt_key not in coord._attempted_voice_styles
                and get_cached(char_name, char_brief) is None
            ):
                coord._attempted_voice_styles.add(attempt_key)
                try:
                    extract_fn(char_name, char_brief, cfg)
                except Exception:
                    logger.debug("background voice style extraction failed", exc_info=True)
