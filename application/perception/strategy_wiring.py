"""Runtime helpers connecting `PerceptionCoordinator` to S1–S7 strategy bundles."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
import logging
import time
from typing import Any

from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.perception import (
    build_perception_translator,
    render_structured_rp_perception_context,
)
from config.providers.perception import GGUF_MODEL_ID
from core.perception.models import PerceptionConfig
from core.perception.strategies import (
    FreshnessContext,
    FreshnessPlan,
    FullVlmStrategy,
    IngestionContext,
    IngestionPlan,
    ModeResolutionResult,
    ResolvedStrategyBundle,
    VlmDecisionContext,
    VlmPerceptionStrategy,
    VlmRequestPlan,
)

logger = logging.getLogger(__name__)
_FULL_VLM_FALLBACK = FullVlmStrategy()


def is_gguf_perception_model(model: str) -> bool:
    """Return True when the configured perception model targets a local GGUF backend."""
    clean = str(model or "").strip()
    return clean == GGUF_MODEL_ID or "gguf" in clean.casefold()


def resolve_coordinator_bundle(
    coord: Any,
    *,
    now_wall: float | None = None,
    now_mono: float | None = None,
) -> tuple[ModeResolutionResult, ResolvedStrategyBundle]:
    """Run S1 mode resolution from current cache/gatekeeper signals and sync S4 cache limits."""
    wall = time.time() if now_wall is None else float(now_wall)
    mono = time.monotonic() if now_mono is None else float(now_mono)
    unanswered, since_user = coord.gatekeeper.engagement_state()
    signals = coord.rp_input_cache.activity_signals(
        now=wall,
        unanswered_proactive_count=unanswered,
        seconds_since_user_reply=since_user,
    )
    if coord._video_call_active and not signals.camera_call:
        signals = replace(signals, camera_call=True)
    result, bundle = coord.strategy_runtime.resolve(signals, now=mono)
    coord.rp_input_cache.sync_active_strategy_limits()
    return result, bundle


def plan_frame_ingestion(
    coord: Any,
    *,
    source: str,
    frame_diff: float,
    has_new_subtitle: bool,
    ocr_enabled: bool,
    is_user_query: bool,
    now_mono: float,
    now_wall: float | None = None,
    admission_mode: bool = True,
) -> IngestionPlan:
    """Evaluate S2 `IngestionStrategy` for an incoming frame or OCR subtitle update."""
    _res, bundle = resolve_coordinator_bundle(coord, now_wall=now_wall, now_mono=now_mono)
    strategy = bundle.ingestion
    actual_since_vlm = (
        9999.0
        if coord._last_infer_monotonic <= 0.0
        else max(0.0, now_mono - coord._last_infer_monotonic)
    )
    actual_since_ocr = (
        9999.0
        if coord._last_ocr_monotonic <= 0.0
        else max(0.0, now_mono - coord._last_ocr_monotonic)
    )
    # In buffered producer admission mode, let the consumer loop enforce `interval_sec`
    # while still honoring S2 modality/diff gating and `max_vlm_idle_sec`.
    min_vlm_floor = float(getattr(strategy, "min_vlm_interval_sec", 0.0) or 0.0)
    effective_since_vlm = (
        max(actual_since_vlm, min_vlm_floor)
        if admission_mode and strategy.strategy_id != "text_dominant"
        else actual_since_vlm
    )
    ctx = IngestionContext(
        source=source,
        frame_diff=max(0.0, min(1.0, float(frame_diff))),
        seconds_since_last_vlm=effective_since_vlm,
        seconds_since_last_ocr=actual_since_ocr,
        has_new_subtitle=has_new_subtitle,
        ocr_enabled=ocr_enabled,
        is_user_query=is_user_query,
    )
    return strategy.plan_ingestion(ctx)


def effective_vlm_interval_sec(
    bundle: ResolvedStrategyBundle,
    cfg: PerceptionConfig,
    *,
    is_user_query: bool = False,
) -> float:
    """Compute effective VLM cadence combining user config with S2 throttling strategies."""
    if is_user_query:
        return 0.0
    strat_min = float(getattr(bundle.ingestion, "min_vlm_interval_sec", 0.0) or 0.0)
    return max(cfg.interval_sec, strat_min)


def resolve_effective_vlm_plan(
    bundle: ResolvedStrategyBundle,
    cfg: PerceptionConfig,
    *,
    has_frame: bool,
    has_telemetry: bool,
    frame_source: str,
    page_changed: bool,
    is_user_query: bool,
) -> tuple[VlmPerceptionStrategy, VlmRequestPlan]:
    """Evaluate S3 `VlmPerceptionStrategy` for the upcoming VLM decision call."""
    gguf = is_gguf_perception_model(cfg.model)
    strategy: VlmPerceptionStrategy = bundle.vlm_perception
    # Preserve full sprite/reflex output on desktop HF/cloud VLMs when scene defaults to `slim_2b_gguf`.
    if strategy.strategy_id == "slim_2b_gguf" and not gguf and cfg.reflex_enabled:
        strategy = _FULL_VLM_FALLBACK

    ctx = VlmDecisionContext(
        is_user_query=is_user_query,
        page_changed=page_changed,
        has_frame=has_frame,
        frame_source=frame_source,
        is_gguf=gguf,
    )
    plan = strategy.plan_request(ctx)
    accept_telemetry = bool(
        bundle.ingestion.plan_ingestion(
            IngestionContext(
                source=frame_source,
                frame_diff=0.0,
                seconds_since_last_vlm=0.0,
                seconds_since_last_ocr=0.0,
                has_new_subtitle=False,
                ocr_enabled=False,
                is_user_query=is_user_query,
            )
        ).accept_game_events
    )
    if (
        has_telemetry
        and not has_frame
        and not plan.should_invoke
        and accept_telemetry
        and strategy.strategy_id != "on_demand_snapshot"
    ):
        plan = replace(plan, should_invoke=True, reason="telemetry_snapshot")
    # Only attach strict `json_schema` response_format on GGUF backends; HF/remote endpoints
    # keep their standard prompt-guided streaming JSON path unless explicitly using GGUF.
    if not gguf and plan.response_format is not None:
        plan = replace(plan, response_format=None)
    return strategy, plan


def ensure_coordinator_turn_freshness(
    coord: Any,
    *,
    source: str = "user",
    user_query: str = "",
    time_fn: Callable[[], float] = time.time,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> FreshnessPlan:
    """Run S5 `FreshnessStrategy` before a turn reads `RPInputCache`."""
    if coord._capture_paused:
        # A paused share takes no new pictures and waits for nothing.
        return FreshnessPlan(False, False, 0.0, False, reason="capture_paused")
    wall_now = time_fn()
    mono_now = monotonic_fn()
    _res, bundle = resolve_coordinator_bundle(coord, now_wall=wall_now, now_mono=mono_now)

    with coord._lock:
        live_active = bool(coord._screen_share_active or coord._video_call_active)
        latest_frame = coord._latest_visual_screen_frame or coord._latest_screen_frame
        since_frame = (
            max(0.0, wall_now - latest_frame.captured_at)
            if latest_frame is not None and latest_frame.captured_at > 0.0
            else None
        )
        ocr_at = coord._latest_ocr[0]
        since_ocr = max(0.0, wall_now - ocr_at) if ocr_at > 0.0 else None
        has_dirty = coord.raw_buffer.has_dirty()
        before_rev = coord.raw_buffer.stats()["revision"]
        worker_alive = coord._worker is not None and coord._worker.is_alive()

    ctx = FreshnessContext(
        source=source,
        user_query=user_query,
        seconds_since_last_frame=since_frame,
        seconds_since_last_ocr=since_ocr,
        has_dirty_buffer=has_dirty,
        screen_share_active=live_active,
    )
    plan = bundle.freshness.plan_freshness(ctx)

    if plan.request_fresh_capture:
        with coord._lock:
            coord._user_query_refresh_until = mono_now + max(2.5, plan.max_wait_sec + 1.5)
        requester = getattr(coord, "_request_fresh_capture", None)
        if callable(requester):
            try:
                requester(plan.reason or "user_query")
            except Exception:
                logger.debug("fresh perception capture request failed", exc_info=True)
        if worker_alive and plan.max_wait_sec > 0.0 and (callable(requester) or has_dirty):
            with coord._analysis_progress:
                coord._wake_event.set()
                target_check = (
                    (lambda: coord._processed_revision > before_rev or coord._stop_event.is_set())
                    if callable(requester)
                    else (
                        lambda: coord._processed_revision >= coord.raw_buffer.stats()["revision"]
                        or coord._stop_event.is_set()
                    )
                )
                coord._analysis_progress.wait_for(target_check, timeout=plan.max_wait_sec)
    elif plan.wait_for_buffer and plan.max_wait_sec > 0.0:
        coord.wait_for_buffered_context(timeout=plan.max_wait_sec)

    return plan


def wire_cache_i18n(
    cache: Any,
    locale: LocaleInput,
    *,
    force_translator: bool = False,
) -> None:
    """Attach YAML-backed `Translator` and `STRUCTURED_RP_PERCEPTION_CONTEXT_SPEC` renderer."""
    if cache is None:
        return
    if force_translator or (
        getattr(cache, "_translator", None) is None
        and getattr(cache, "_translator_provider", None) is None
    ):
        if hasattr(cache, "set_translator_provider"):
            cache.set_translator_provider(
                lambda: build_perception_translator(resolve_dynamic_locale(locale))
            )
    if getattr(cache, "_structured_renderer", None) is None and hasattr(
        cache, "set_structured_renderer"
    ):
        cache.set_structured_renderer(
            lambda rendered, **kwargs: render_structured_rp_perception_context(
                rendered,
                locale=resolve_dynamic_locale(locale),
                **kwargs,
            )
        )


__all__ = [
    "effective_vlm_interval_sec",
    "ensure_coordinator_turn_freshness",
    "is_gguf_perception_model",
    "plan_frame_ingestion",
    "resolve_coordinator_bundle",
    "resolve_effective_vlm_plan",
    "wire_cache_i18n",
]
