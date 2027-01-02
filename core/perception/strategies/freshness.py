"""S5 FreshnessStrategy interface and built-in user-query synchronization strategies."""

from __future__ import annotations

import re
from typing import Protocol, runtime_checkable

from core.perception.strategies.contracts import FreshnessContext, FreshnessPlan
from core.perception.strategies.registry import StrategyRegistry

_IMMEDIATE_QUERY_RE = re.compile(
    r"(现在|此刻|眼前|刚刚|刚才|这页|这张|这个|屏幕|画面|看到|看得到|讲到哪|"
    r"what(?:'s| is) on|right now|currently|this page|this slide|see my screen|"
    r"今|ここ|この画面|見える)",
    re.IGNORECASE,
)


def _looks_like_immediate_query(query: str) -> bool:
    return bool(_IMMEDIATE_QUERY_RE.search(str(query or "").strip()))


@runtime_checkable
class FreshnessStrategy(Protocol):
    """Synchronize live capture/OCR before user or proactive turns enter the main RP LLM."""

    strategy_id: str

    def plan_freshness(self, context: FreshnessContext) -> FreshnessPlan: ...


class OnDemandSyncCaptureStrategy:
    """Request a fresh frame/OCR on user turns if stale and wait briefly (<= max_wait_sec)."""

    strategy_id = "on_demand_sync_capture"

    def __init__(
        self,
        *,
        stale_after_sec: float = 1.5,
        max_wait_sec: float = 1.2,
    ) -> None:
        self.stale_after_sec = max(0.1, float(stale_after_sec))
        self.max_wait_sec = max(0.1, min(3.0, float(max_wait_sec)))

    def plan_freshness(self, context: FreshnessContext) -> FreshnessPlan:
        focus_recent = _looks_like_immediate_query(context.user_query)
        if context.source != "user" or not context.screen_share_active:
            return FreshnessPlan(
                request_fresh_capture=False,
                wait_for_buffer=context.has_dirty_buffer,
                max_wait_sec=self.max_wait_sec if context.has_dirty_buffer else 0.0,
                focus_recent_only=focus_recent,
                reason="non_user_or_inactive",
            )

        frame_stale = (
            context.seconds_since_last_frame is None
            or context.seconds_since_last_frame >= self.stale_after_sec
        )
        ocr_stale = (
            context.seconds_since_last_ocr is not None
            and context.seconds_since_last_ocr >= self.stale_after_sec
        )
        need_capture = frame_stale or ocr_stale
        return FreshnessPlan(
            request_fresh_capture=need_capture,
            wait_for_buffer=need_capture or context.has_dirty_buffer,
            max_wait_sec=self.max_wait_sec,
            focus_recent_only=focus_recent,
            reason="sync_stale_capture" if need_capture else "fresh_enough",
        )


class BufferWaitOnlyStrategy:
    """Wait briefly for in-flight buffered frames without issuing a new frontend capture."""

    strategy_id = "buffer_wait_only"

    def __init__(self, *, max_wait_sec: float = 1.0) -> None:
        self.max_wait_sec = max(0.1, min(3.0, float(max_wait_sec)))

    def plan_freshness(self, context: FreshnessContext) -> FreshnessPlan:
        return FreshnessPlan(
            request_fresh_capture=False,
            wait_for_buffer=bool(context.has_dirty_buffer),
            max_wait_sec=self.max_wait_sec if context.has_dirty_buffer else 0.0,
            focus_recent_only=_looks_like_immediate_query(context.user_query),
            reason="wait_dirty_buffer" if context.has_dirty_buffer else "buffer_clean",
        )


class DirectCacheSnapshotStrategy:
    """Read cached perception state immediately with zero waiting or capture triggers."""

    strategy_id = "direct_cache_snapshot"

    def plan_freshness(self, context: FreshnessContext) -> FreshnessPlan:
        return FreshnessPlan(
            request_fresh_capture=False,
            wait_for_buffer=False,
            max_wait_sec=0.0,
            focus_recent_only=_looks_like_immediate_query(context.user_query),
            reason="direct_snapshot",
        )


def register_builtin_freshness_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S5 FreshnessStrategy factories."""
    registry.register("freshness", OnDemandSyncCaptureStrategy.strategy_id, OnDemandSyncCaptureStrategy)
    registry.register("freshness", BufferWaitOnlyStrategy.strategy_id, BufferWaitOnlyStrategy)
    registry.register("freshness", DirectCacheSnapshotStrategy.strategy_id, DirectCacheSnapshotStrategy)


__all__ = [
    "BufferWaitOnlyStrategy",
    "DirectCacheSnapshotStrategy",
    "FreshnessStrategy",
    "OnDemandSyncCaptureStrategy",
    "register_builtin_freshness_strategies",
]
