"""S2 IngestionStrategy interface and built-in capture/modality-gating implementations."""

from __future__ import annotations

from typing import Literal, Protocol, runtime_checkable

from core.perception.strategies.contracts import IngestionContext, IngestionPlan
from core.perception.strategies.registry import StrategyRegistry

OcrScopeMode = Literal["auto", "bottom", "full", "region", "cursor"]
_VALID_OCR_MODES: frozenset[str] = frozenset({"auto", "bottom", "full", "region", "cursor"})


def _normalize_ocr_mode(mode: str, fallback: OcrScopeMode = "bottom") -> OcrScopeMode:
    clean = str(mode or "").strip().lower()
    return clean if clean in _VALID_OCR_MODES else fallback  # type: ignore[return-value]


@runtime_checkable
class IngestionStrategy(Protocol):
    """Decide modality priority, OCR scope, and VLM wakeup gating per incoming frame."""

    strategy_id: str

    def plan_ingestion(self, context: IngestionContext) -> IngestionPlan: ...


class TextDominantIngestionStrategy:
    """Text/OCR-first ingestion for knowledge videos and reading: suppresses talking-head VLM noise."""

    strategy_id = "text_dominant"

    def __init__(
        self,
        *,
        vlm_diff_threshold: float = 0.24,
        slide_diff_threshold: float = 0.22,
        max_vlm_idle_sec: float = 25.0,
        min_vlm_interval_sec: float = 6.0,
        ocr_scope_mode: OcrScopeMode = "bottom",
        slide_ocr_scope_mode: OcrScopeMode = "full",
    ) -> None:
        self.vlm_diff_threshold = max(0.0, float(vlm_diff_threshold))
        self.slide_diff_threshold = max(0.0, float(slide_diff_threshold))
        self.max_vlm_idle_sec = max(1.0, float(max_vlm_idle_sec))
        self.min_vlm_interval_sec = max(0.5, float(min_vlm_interval_sec))
        self.ocr_scope_mode = _normalize_ocr_mode(ocr_scope_mode, "bottom")
        self.slide_ocr_scope_mode = _normalize_ocr_mode(slide_ocr_scope_mode, "full")

    def plan_ingestion(self, context: IngestionContext) -> IngestionPlan:
        large_slide_change = context.frame_diff >= self.slide_diff_threshold
        scope = self.slide_ocr_scope_mode if large_slide_change else self.ocr_scope_mode
        if context.is_user_query:
            return IngestionPlan(
                run_ocr=context.ocr_enabled,
                ocr_scope_mode=scope,
                run_vlm=True,
                accept_game_events=False,
                reason="user_query_refresh",
            )
        can_run_vlm = context.seconds_since_last_vlm >= self.min_vlm_interval_sec
        should_wake_vlm = can_run_vlm and (
            context.frame_diff >= self.vlm_diff_threshold
            or context.seconds_since_last_vlm >= self.max_vlm_idle_sec
        )
        return IngestionPlan(
            run_ocr=context.ocr_enabled,
            ocr_scope_mode=scope,
            run_vlm=should_wake_vlm,
            accept_game_events=False,
            reason="slide_or_idle_refresh" if should_wake_vlm else "text_stream_only",
        )


class BalancedMediaIngestionStrategy:
    """Dual-track OCR + visual frame ingestion for anime, story media, and variety shows."""

    strategy_id = "balanced_media"

    def __init__(
        self,
        *,
        vlm_diff_threshold: float = 0.06,
        min_vlm_interval_sec: float = 2.0,
        ocr_scope_mode: OcrScopeMode = "bottom",
    ) -> None:
        self.vlm_diff_threshold = max(0.0, float(vlm_diff_threshold))
        self.min_vlm_interval_sec = max(0.4, float(min_vlm_interval_sec))
        self.ocr_scope_mode = _normalize_ocr_mode(ocr_scope_mode, "bottom")

    def plan_ingestion(self, context: IngestionContext) -> IngestionPlan:
        should_wake_vlm = context.is_user_query or (
            context.seconds_since_last_vlm >= self.min_vlm_interval_sec
            and (context.frame_diff >= self.vlm_diff_threshold or context.has_new_subtitle)
        )
        return IngestionPlan(
            run_ocr=context.ocr_enabled,
            ocr_scope_mode=self.ocr_scope_mode,
            run_vlm=should_wake_vlm,
            accept_game_events=False,
            reason="balanced_media_trigger" if should_wake_vlm else "below_media_threshold",
        )


class VisualActionIngestionStrategy:
    """High-cadence visual + game telemetry ingestion for active gameplay."""

    strategy_id = "visual_action"

    def __init__(
        self,
        *,
        vlm_diff_threshold: float = 0.04,
        min_vlm_interval_sec: float = 1.2,
        ocr_scope_mode: OcrScopeMode = "bottom",
        run_ocr: bool = True,
    ) -> None:
        self.vlm_diff_threshold = max(0.0, float(vlm_diff_threshold))
        self.min_vlm_interval_sec = max(0.4, float(min_vlm_interval_sec))
        self.ocr_scope_mode = _normalize_ocr_mode(ocr_scope_mode, "bottom")
        self.run_ocr = bool(run_ocr)

    def plan_ingestion(self, context: IngestionContext) -> IngestionPlan:
        should_wake_vlm = context.is_user_query or (
            context.seconds_since_last_vlm >= self.min_vlm_interval_sec
            and context.frame_diff >= self.vlm_diff_threshold
        )
        return IngestionPlan(
            run_ocr=self.run_ocr and context.ocr_enabled,
            ocr_scope_mode=self.ocr_scope_mode,
            run_vlm=should_wake_vlm,
            accept_game_events=True,
            reason="visual_action_trigger" if should_wake_vlm else "action_throttle",
        )


class CameraCallIngestionStrategy:
    """Pure live-camera ingestion with OCR and game telemetry disabled."""

    strategy_id = "camera_call"

    def __init__(
        self,
        *,
        vlm_diff_threshold: float = 0.04,
        min_vlm_interval_sec: float = 1.5,
        max_vlm_idle_sec: float = 12.0,
    ) -> None:
        self.vlm_diff_threshold = max(0.0, float(vlm_diff_threshold))
        self.min_vlm_interval_sec = max(0.4, float(min_vlm_interval_sec))
        self.max_vlm_idle_sec = max(self.min_vlm_interval_sec, float(max_vlm_idle_sec))

    def plan_ingestion(self, context: IngestionContext) -> IngestionPlan:
        active_change = context.is_user_query or (
            context.seconds_since_last_vlm >= self.min_vlm_interval_sec
            and context.frame_diff >= self.vlm_diff_threshold
        )
        idle_refresh = not active_change and context.seconds_since_last_vlm >= self.max_vlm_idle_sec
        should_wake_vlm = active_change or idle_refresh
        reason = (
            "camera_frame"
            if active_change
            else ("camera_idle_refresh" if idle_refresh else "camera_throttle")
        )
        return IngestionPlan(
            run_ocr=False,
            ocr_scope_mode="bottom",
            run_vlm=should_wake_vlm,
            accept_game_events=False,
            reason=reason,
        )


def register_builtin_ingestion_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S2 IngestionStrategy factories."""
    registry.register("ingestion", TextDominantIngestionStrategy.strategy_id, TextDominantIngestionStrategy)
    registry.register("ingestion", BalancedMediaIngestionStrategy.strategy_id, BalancedMediaIngestionStrategy)
    registry.register("ingestion", VisualActionIngestionStrategy.strategy_id, VisualActionIngestionStrategy)
    registry.register("ingestion", CameraCallIngestionStrategy.strategy_id, CameraCallIngestionStrategy)


__all__ = [
    "BalancedMediaIngestionStrategy",
    "CameraCallIngestionStrategy",
    "IngestionStrategy",
    "TextDominantIngestionStrategy",
    "VisualActionIngestionStrategy",
    "register_builtin_ingestion_strategies",
]
