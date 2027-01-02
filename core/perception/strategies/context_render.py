"""S7 ContextRenderStrategy interface and pure structured inverted-pyramid planners."""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from core.perception.strategies.contracts import (
    ContextRenderInput,
    RenderedContext,
    RenderedContextItem,
    RenderedContextSection,
)
from core.perception.strategies.registry import StrategyRegistry


@runtime_checkable
class ContextRenderStrategy(Protocol):
    """Order and filter NOW / RECENT / ARCHIVE perception context into structured sections."""

    strategy_id: str

    def render(self, data: ContextRenderInput) -> RenderedContext: ...


def _assemble_sections(
    sections: list[RenderedContextSection],
    *,
    omitted_visual_noise: bool = False,
    video_call_active: bool = False,
    active_game: str = "",
) -> RenderedContext:
    non_empty = tuple(sec for sec in sections if sec.items)
    return RenderedContext(
        sections=non_empty,
        omitted_visual_noise=omitted_visual_noise,
        video_call_active=video_call_active,
        active_game=str(active_game or "").strip(),
    )


def _collect_archive_items(data: ContextRenderInput) -> tuple[RenderedContextItem, ...]:
    if data.focus_recent_only:
        return ()
    items: list[RenderedContextItem] = []
    if data.overall_summary.strip():
        items.append(RenderedContextItem(kind="overall", text=data.overall_summary.strip()))
    for ep in data.episodes:
        summary = ep.summary.strip()
        if summary:
            items.append(
                RenderedContextItem(
                    kind="episode",
                    text=summary,
                    episode_index=ep.index,
                )
            )
    return tuple(items)


def _text_item(text: str, source: str) -> RenderedContextItem:
    return RenderedContextItem(
        kind="text",
        text=text.strip(),
        source=str(source or "subtitle").strip() or "subtitle",
    )


class NowFirstInvertedPyramidRenderStrategy:
    """Universal inverted-pyramid layout: NOW (0~15s) -> RECENT -> ARCHIVE."""

    strategy_id = "now_first_inverted_pyramid"

    def __init__(self, *, now_max_age_sec: float = 15.0) -> None:
        self.now_max_age_sec = max(2.0, float(now_max_age_sec))

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        now_items: list[RenderedContextItem] = []
        fresh_enough = (
            data.current_age_sec is None or data.current_age_sec <= self.now_max_age_sec
        )
        if fresh_enough:
            if data.current_visual.strip():
                now_items.append(
                    RenderedContextItem(kind="screen", text=data.current_visual.strip())
                )
            if data.current_text.strip():
                now_items.append(_text_item(data.current_text, data.current_text_source))
        if data.player_busy:
            now_items.append(RenderedContextItem(kind="player_busy"))
        if now_items:
            sections.append(
                RenderedContextSection(
                    kind="now",
                    heading_key="perception.ctx_section_now",
                    items=tuple(now_items),
                )
            )

        recent_items: list[RenderedContextItem] = [
            *(
                RenderedContextItem(kind="visual", text=item.strip())
                for item in data.recent_visuals
                if item.strip()
            ),
            *(_text_item(txt, src) for src, txt in data.recent_texts if txt.strip()),
        ]
        if recent_items:
            sections.append(
                RenderedContextSection(
                    kind="recent",
                    heading_key="perception.ctx_section_recent",
                    items=tuple(recent_items),
                )
            )

        archive_items = _collect_archive_items(data)
        if archive_items:
            sections.append(
                RenderedContextSection(
                    kind="archive",
                    heading_key="perception.ctx_section_archive",
                    items=archive_items,
                )
            )

        return _assemble_sections(
            sections,
            omitted_visual_noise=False,
            active_game=data.active_game,
        )


class KnowledgeNotesRenderStrategy:
    """Knowledge-video & reading renderer: suppresses talking-head noise, prioritizes transcript & notes."""

    strategy_id = "knowledge_notes"

    def __init__(self, *, suppress_visual_noise: bool = True) -> None:
        self.suppress_visual_noise = bool(suppress_visual_noise)

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        had_visual = bool(
            data.current_visual.strip() or any(v.strip() for v in data.recent_visuals)
        )
        omitted_noise = self.suppress_visual_noise and had_visual

        now_items: list[RenderedContextItem] = []
        if data.current_text.strip():
            now_items.append(_text_item(data.current_text, data.current_text_source))
        if not self.suppress_visual_noise and data.current_visual.strip():
            now_items.append(
                RenderedContextItem(kind="slide", text=data.current_visual.strip())
            )
        if now_items:
            sections.append(
                RenderedContextSection(
                    kind="now",
                    heading_key="perception.ctx_section_now",
                    items=tuple(now_items),
                )
            )

        transcript_items = tuple(
            _text_item(txt, src) for src, txt in data.recent_texts if txt.strip()
        )
        if transcript_items:
            sections.append(
                RenderedContextSection(
                    kind="recent_transcript",
                    heading_key="perception.ctx_section_recent_transcript",
                    items=transcript_items,
                )
            )

        archive_items = _collect_archive_items(data)
        if archive_items:
            sections.append(
                RenderedContextSection(
                    kind="knowledge_notes",
                    heading_key="perception.ctx_section_knowledge_notes",
                    items=archive_items,
                )
            )

        return _assemble_sections(
            sections,
            omitted_visual_noise=omitted_noise,
            active_game=data.active_game,
        )


class StoryCompanionRenderStrategy:
    """Dual-track media renderer preserving fresh visual cuts alongside subtitles and story archive."""

    strategy_id = "story_companion"

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        now_items: list[RenderedContextItem] = []
        if data.current_visual.strip():
            now_items.append(
                RenderedContextItem(kind="scene", text=data.current_visual.strip())
            )
        if data.current_text.strip():
            now_items.append(_text_item(data.current_text, data.current_text_source))
        if now_items:
            sections.append(
                RenderedContextSection(
                    kind="now",
                    heading_key="perception.ctx_section_now",
                    items=tuple(now_items),
                )
            )

        recent_items: list[RenderedContextItem] = [
            *(
                RenderedContextItem(kind="cut", text=item.strip())
                for item in data.recent_visuals
                if item.strip()
            ),
            *(_text_item(txt, src) for src, txt in data.recent_texts if txt.strip()),
        ]
        if recent_items:
            sections.append(
                RenderedContextSection(
                    kind="recent",
                    heading_key="perception.ctx_section_recent",
                    items=tuple(recent_items),
                )
            )

        archive_items = _collect_archive_items(data)
        if archive_items:
            sections.append(
                RenderedContextSection(
                    kind="story_archive",
                    heading_key="perception.ctx_section_story_archive",
                    items=archive_items,
                )
            )

        return _assemble_sections(
            sections,
            omitted_visual_noise=False,
            active_game=data.active_game,
        )


class CameraLiveRenderStrategy:
    """Live camera call renderer: current camera view + brief recent beats only."""

    strategy_id = "camera_live"

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        if data.current_visual.strip():
            sections.append(
                RenderedContextSection(
                    kind="now",
                    heading_key="perception.ctx_section_now",
                    items=(RenderedContextItem(kind="camera", text=data.current_visual.strip()),),
                )
            )
        recent_items = tuple(
            RenderedContextItem(kind="camera", text=item.strip())
            for item in data.recent_visuals
            if item.strip()
        )
        if recent_items:
            sections.append(
                RenderedContextSection(
                    kind="recent",
                    heading_key="perception.ctx_section_recent",
                    items=recent_items,
                )
            )
        return _assemble_sections(
            sections,
            omitted_visual_noise=False,
            video_call_active=True,
            active_game=data.active_game,
        )


def register_builtin_context_render_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S7 ContextRenderStrategy factories."""
    registry.register(
        "context_render",
        NowFirstInvertedPyramidRenderStrategy.strategy_id,
        NowFirstInvertedPyramidRenderStrategy,
    )
    registry.register(
        "context_render",
        KnowledgeNotesRenderStrategy.strategy_id,
        KnowledgeNotesRenderStrategy,
    )
    registry.register(
        "context_render",
        StoryCompanionRenderStrategy.strategy_id,
        StoryCompanionRenderStrategy,
    )
    registry.register(
        "context_render",
        CameraLiveRenderStrategy.strategy_id,
        CameraLiveRenderStrategy,
    )


__all__ = [
    "CameraLiveRenderStrategy",
    "ContextRenderStrategy",
    "KnowledgeNotesRenderStrategy",
    "NowFirstInvertedPyramidRenderStrategy",
    "StoryCompanionRenderStrategy",
    "register_builtin_context_render_strategies",
]
