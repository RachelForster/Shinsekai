"""S4 MemoryStrategy interface and built-in window, compaction, and recall implementations."""

from __future__ import annotations

from collections.abc import Sequence
import re
from typing import Protocol, runtime_checkable

from core.perception.cache.tracks import observation_key
from core.perception.models import VisionEpisode
from core.perception.strategies.contracts import (
    MemoryCompactionDecision,
    MemoryCompactionInput,
    MemoryPolicySpec,
)
from core.perception.strategies.registry import StrategyRegistry

_QUERY_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}|[\u4e00-\u9fff\u3040-\u30ff]{2,}")


@runtime_checkable
class MemoryStrategy(Protocol):
    """Define cache capacity, summary compaction triggers, and episode recall ranking."""

    strategy_id: str

    def policy_spec(self) -> MemoryPolicySpec: ...

    def should_compact(self, metrics: MemoryCompactionInput) -> MemoryCompactionDecision: ...

    def select_episodes_for_recall(
        self,
        episodes: Sequence[VisionEpisode],
        *,
        query: str = "",
    ) -> tuple[VisionEpisode, ...]: ...


def _query_terms(query: str) -> tuple[str, ...]:
    tokens: list[str] = []
    for raw in _QUERY_TOKEN_RE.findall(str(query or "")):
        norm = observation_key(raw)
        if norm and norm not in tokens:
            tokens.append(norm)
            if len(norm) >= 4 and any(ord(ch) > 127 for ch in norm):
                for idx in range(len(norm) - 1):
                    bigram = norm[idx : idx + 2]
                    if bigram not in tokens:
                        tokens.append(bigram)
    return tuple(tokens)


def _rank_episodes_by_query_and_recency(
    episodes: Sequence[VisionEpisode],
    *,
    query: str,
    limit: int,
) -> tuple[VisionEpisode, ...]:
    items = list(episodes)
    if not items or limit <= 0:
        return ()
    terms = _query_terms(query)
    if not terms:
        return tuple(items[-limit:])

    total = len(items)
    scored: list[tuple[int, int, VisionEpisode]] = []
    for idx, episode in enumerate(items):
        ep_key = observation_key(episode.summary)
        hits = sum(1 for term in terms if term in ep_key)
        recency_rank = idx - total  # strictly preserves chronological tie-breaking
        scored.append((hits, recency_rank, episode))

    if any(hits > 0 for hits, _rank, _ep in scored):
        top = sorted(scored, key=lambda row: (row[0], row[1]), reverse=True)[:limit]
        chosen = sorted((row[2] for row in top), key=lambda ep: (ep.end_ts, ep.index))
        return tuple(chosen)
    return tuple(items[-limit:])


class _BaseMemoryStrategy:
    """Shared bounded-parameter memory strategy base."""

    strategy_id = "base"

    def __init__(
        self,
        *,
        live_window_sec: float,
        max_text_items: int,
        max_text_chars: int,
        max_visual_beats: int,
        merge_adjacent_text: bool,
        keep_visual_slot_in_summary: bool,
        episode_max_chars: int,
        overall_max_chars: int,
        max_recalled_episodes: int,
        compact_min_items: int,
        compact_batch_items: int,
        compact_interval_sec: float,
    ) -> None:
        self._spec = MemoryPolicySpec(
            live_window_sec=max(15.0, float(live_window_sec)),
            max_text_items=max(4, int(max_text_items)),
            max_text_chars=max(200, int(max_text_chars)),
            max_visual_beats=max(1, int(max_visual_beats)),
            merge_adjacent_text=bool(merge_adjacent_text),
            keep_visual_slot_in_summary=bool(keep_visual_slot_in_summary),
            episode_max_chars=max(60, int(episode_max_chars)),
            overall_max_chars=max(100, int(overall_max_chars)),
            max_recalled_episodes=max(1, int(max_recalled_episodes)),
        )
        self.compact_min_items = max(1, int(compact_min_items))
        self.compact_batch_items = max(2, int(compact_batch_items))
        self.compact_interval_sec = max(20.0, float(compact_interval_sec))

    def policy_spec(self) -> MemoryPolicySpec:
        return self._spec

    def should_compact(self, metrics: MemoryCompactionInput) -> MemoryCompactionDecision:
        if metrics.staged_item_count < self.compact_min_items:
            return MemoryCompactionDecision(False, "below_min_items")
        if metrics.staged_item_count >= self.compact_batch_items:
            return MemoryCompactionDecision(True, "batch_items_reached")
        if metrics.seconds_since_last_summary >= self.compact_interval_sec:
            return MemoryCompactionDecision(True, "interval_due")
        return MemoryCompactionDecision(False, "accumulating")

    def select_episodes_for_recall(
        self,
        episodes: Sequence[VisionEpisode],
        *,
        query: str = "",
    ) -> tuple[VisionEpisode, ...]:
        return _rank_episodes_by_query_and_recency(
            episodes,
            query=query,
            limit=self._spec.max_recalled_episodes,
        )


class KnowledgeOutlineMemoryStrategy(_BaseMemoryStrategy):
    """Long text buffer + char/topic-triggered knowledge cards (omitting talking-head visual slots)."""

    strategy_id = "knowledge_outline"

    def __init__(
        self,
        *,
        live_window_sec: float = 240.0,
        max_text_items: int = 160,
        max_text_chars: int = 2200,
        max_visual_beats: int = 3,
        episode_max_chars: int = 400,
        overall_max_chars: int = 800,
        max_recalled_episodes: int = 5,
        compact_min_chars: int = 1400,
        topic_change_min_chars: int = 400,
        compact_interval_sec: float = 240.0,
    ) -> None:
        super().__init__(
            live_window_sec=live_window_sec,
            max_text_items=max_text_items,
            max_text_chars=max_text_chars,
            max_visual_beats=max_visual_beats,
            merge_adjacent_text=True,
            keep_visual_slot_in_summary=False,
            episode_max_chars=episode_max_chars,
            overall_max_chars=overall_max_chars,
            max_recalled_episodes=max_recalled_episodes,
            compact_min_items=4,
            compact_batch_items=120,
            compact_interval_sec=compact_interval_sec,
        )
        self.compact_min_chars = max(200, int(compact_min_chars))
        self.topic_change_min_chars = max(100, int(topic_change_min_chars))

    def should_compact(self, metrics: MemoryCompactionInput) -> MemoryCompactionDecision:
        if metrics.staged_char_count >= self.compact_min_chars:
            return MemoryCompactionDecision(True, "char_budget_reached")
        if metrics.page_or_topic_changed and metrics.staged_char_count >= self.topic_change_min_chars:
            return MemoryCompactionDecision(True, "topic_or_page_changed")
        if (
            metrics.staged_item_count >= self.compact_min_items
            and metrics.seconds_since_last_summary >= self.compact_interval_sec
        ):
            return MemoryCompactionDecision(True, "interval_due")
        return MemoryCompactionDecision(False, "accumulating_knowledge")


class EpisodicStoryMemoryStrategy(_BaseMemoryStrategy):
    """Balanced dual-track story/anime memory preserving visual beats and turning points."""

    strategy_id = "episodic_story"

    def __init__(
        self,
        *,
        live_window_sec: float = 90.0,
        max_text_items: int = 48,
        max_text_chars: int = 1200,
        max_visual_beats: int = 10,
        episode_max_chars: int = 180,
        overall_max_chars: int = 300,
        max_recalled_episodes: int = 3,
        compact_batch_items: int = 24,
        compact_interval_sec: float = 120.0,
    ) -> None:
        super().__init__(
            live_window_sec=live_window_sec,
            max_text_items=max_text_items,
            max_text_chars=max_text_chars,
            max_visual_beats=max_visual_beats,
            merge_adjacent_text=True,
            keep_visual_slot_in_summary=True,
            episode_max_chars=episode_max_chars,
            overall_max_chars=overall_max_chars,
            max_recalled_episodes=max_recalled_episodes,
            compact_min_items=2,
            compact_batch_items=compact_batch_items,
            compact_interval_sec=compact_interval_sec,
        )


class ActionWindowMemoryStrategy(_BaseMemoryStrategy):
    """Short, fast-turnover working window for gameplay combat and exploration."""

    strategy_id = "action_window"

    def __init__(
        self,
        *,
        live_window_sec: float = 45.0,
        max_text_items: int = 16,
        max_text_chars: int = 600,
        max_visual_beats: int = 8,
        episode_max_chars: int = 140,
        overall_max_chars: int = 220,
        max_recalled_episodes: int = 2,
        compact_batch_items: int = 16,
        compact_interval_sec: float = 90.0,
    ) -> None:
        super().__init__(
            live_window_sec=live_window_sec,
            max_text_items=max_text_items,
            max_text_chars=max_text_chars,
            max_visual_beats=max_visual_beats,
            merge_adjacent_text=False,
            keep_visual_slot_in_summary=True,
            episode_max_chars=episode_max_chars,
            overall_max_chars=overall_max_chars,
            max_recalled_episodes=max_recalled_episodes,
            compact_min_items=2,
            compact_batch_items=compact_batch_items,
            compact_interval_sec=compact_interval_sec,
        )


class ReadingFocusMemoryStrategy(_BaseMemoryStrategy):
    """Highlight/cursor-centric working window for documents, articles, and code."""

    strategy_id = "reading_focus"

    def __init__(
        self,
        *,
        live_window_sec: float = 180.0,
        max_text_items: int = 60,
        max_text_chars: int = 1800,
        max_visual_beats: int = 4,
        episode_max_chars: int = 240,
        overall_max_chars: int = 400,
        max_recalled_episodes: int = 3,
        compact_batch_items: int = 24,
        compact_interval_sec: float = 180.0,
    ) -> None:
        super().__init__(
            live_window_sec=live_window_sec,
            max_text_items=max_text_items,
            max_text_chars=max_text_chars,
            max_visual_beats=max_visual_beats,
            merge_adjacent_text=True,
            keep_visual_slot_in_summary=False,
            episode_max_chars=episode_max_chars,
            overall_max_chars=overall_max_chars,
            max_recalled_episodes=max_recalled_episodes,
            compact_min_items=2,
            compact_batch_items=compact_batch_items,
            compact_interval_sec=compact_interval_sec,
        )


def register_builtin_memory_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S4 MemoryStrategy factories."""
    registry.register("memory", KnowledgeOutlineMemoryStrategy.strategy_id, KnowledgeOutlineMemoryStrategy)
    registry.register("memory", EpisodicStoryMemoryStrategy.strategy_id, EpisodicStoryMemoryStrategy)
    registry.register("memory", ActionWindowMemoryStrategy.strategy_id, ActionWindowMemoryStrategy)
    registry.register("memory", ReadingFocusMemoryStrategy.strategy_id, ReadingFocusMemoryStrategy)


__all__ = [
    "ActionWindowMemoryStrategy",
    "EpisodicStoryMemoryStrategy",
    "KnowledgeOutlineMemoryStrategy",
    "MemoryStrategy",
    "ReadingFocusMemoryStrategy",
    "register_builtin_memory_strategies",
]
