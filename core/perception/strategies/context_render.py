"""S7 ContextRenderStrategy interface and inverted-pyramid context renderers."""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from core.perception.strategies.contracts import (
    ContextRenderInput,
    RenderedContext,
    RenderedContextSection,
)
from core.perception.strategies.registry import StrategyRegistry


@runtime_checkable
class ContextRenderStrategy(Protocol):
    """Order and filter NOW / RECENT / ARCHIVE perception context for the main RP LLM."""

    strategy_id: str

    def render(self, data: ContextRenderInput) -> RenderedContext: ...


def _assemble_sections(
    sections: list[RenderedContextSection],
    *,
    omitted_visual_noise: bool = False,
) -> RenderedContext:
    non_empty = tuple(sec for sec in sections if sec.lines)
    chunks = [
        "\n".join((sec.heading, *sec.lines))
        for sec in non_empty
    ]
    return RenderedContext(
        sections=non_empty,
        text="\n\n".join(chunks),
        omitted_visual_noise=omitted_visual_noise,
    )


def _format_archive_lines(data: ContextRenderInput) -> list[str]:
    if data.focus_recent_only:
        return []
    lines: list[str] = []
    if data.overall_summary.strip():
        lines.append(f"  * [Overall] {data.overall_summary.strip()}")
    for ep in data.episodes:
        if ep.summary.strip():
            lines.append(f"  * [Episode #{ep.index}] {ep.summary.strip()}")
    return lines


class NowFirstInvertedPyramidRenderStrategy:
    """Universal inverted-pyramid layout: NOW (0~15s) -> RECENT -> ARCHIVE."""

    strategy_id = "now_first_inverted_pyramid"

    def __init__(self, *, now_max_age_sec: float = 15.0) -> None:
        self.now_max_age_sec = max(2.0, float(now_max_age_sec))

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        now_lines: list[str] = []
        fresh_enough = (
            data.current_age_sec is None or data.current_age_sec <= self.now_max_age_sec
        )
        if fresh_enough:
            if data.current_visual.strip():
                now_lines.append(f"  * [Screen] {data.current_visual.strip()}")
            if data.current_text.strip():
                now_lines.append(f"  * [{data.current_text_source}] {data.current_text.strip()}")
        if data.player_busy:
            now_lines.append("  * [Status] Player is actively busy.")
        if now_lines:
            sections.append(RenderedContextSection("[NOW]", tuple(now_lines)))

        recent_lines: list[str] = [
            *(f"  * [Visual] {item.strip()}" for item in data.recent_visuals if item.strip()),
            *(f"  * [{src}] {txt.strip()}" for src, txt in data.recent_texts if txt.strip()),
        ]
        if recent_lines:
            sections.append(RenderedContextSection("[RECENT]", tuple(recent_lines)))

        archive_lines = _format_archive_lines(data)
        if archive_lines:
            sections.append(RenderedContextSection("[ARCHIVE - Background only]", tuple(archive_lines)))

        return _assemble_sections(sections, omitted_visual_noise=False)


class KnowledgeNotesRenderStrategy:
    """Knowledge-video & reading renderer: suppresses talking-head visual noise, prioritizes transcript & notes."""

    strategy_id = "knowledge_notes"

    def __init__(self, *, suppress_visual_noise: bool = True) -> None:
        self.suppress_visual_noise = bool(suppress_visual_noise)

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        had_visual = bool(data.current_visual.strip() or any(v.strip() for v in data.recent_visuals))
        omitted_noise = self.suppress_visual_noise and had_visual

        now_lines: list[str] = []
        if data.current_text.strip():
            now_lines.append(f"  * [{data.current_text_source}] {data.current_text.strip()}")
        if not self.suppress_visual_noise and data.current_visual.strip():
            now_lines.append(f"  * [Slide] {data.current_visual.strip()}")
        if now_lines:
            sections.append(RenderedContextSection("[NOW]", tuple(now_lines)))

        transcript_lines = [
            f"  * [{src}] {txt.strip()}" for src, txt in data.recent_texts if txt.strip()
        ]
        if transcript_lines:
            sections.append(RenderedContextSection("[RECENT TRANSCRIPT]", tuple(transcript_lines)))

        archive_lines = _format_archive_lines(data)
        if archive_lines:
            sections.append(RenderedContextSection("[KNOWLEDGE NOTES]", tuple(archive_lines)))

        return _assemble_sections(sections, omitted_visual_noise=omitted_noise)


class StoryCompanionRenderStrategy:
    """Dual-track media renderer preserving fresh visual cuts alongside subtitles and bottom story archive."""

    strategy_id = "story_companion"

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        now_lines: list[str] = []
        if data.current_visual.strip():
            now_lines.append(f"  * [Scene] {data.current_visual.strip()}")
        if data.current_text.strip():
            now_lines.append(f"  * [{data.current_text_source}] {data.current_text.strip()}")
        if now_lines:
            sections.append(RenderedContextSection("[NOW]", tuple(now_lines)))

        recent_lines: list[str] = [
            *(f"  * [Cut] {item.strip()}" for item in data.recent_visuals if item.strip()),
            *(f"  * [{src}] {txt.strip()}" for src, txt in data.recent_texts if txt.strip()),
        ]
        if recent_lines:
            sections.append(RenderedContextSection("[RECENT]", tuple(recent_lines)))

        archive_lines = _format_archive_lines(data)
        if archive_lines:
            sections.append(RenderedContextSection("[STORY ARCHIVE]", tuple(archive_lines)))

        return _assemble_sections(sections, omitted_visual_noise=False)


class CameraLiveRenderStrategy:
    """Live camera call renderer: current camera view + brief recent beats only (no subtitles/archive)."""

    strategy_id = "camera_live"

    def render(self, data: ContextRenderInput) -> RenderedContext:
        sections: list[RenderedContextSection] = []
        if data.current_visual.strip():
            sections.append(
                RenderedContextSection("[NOW]", (f"  * [Camera] {data.current_visual.strip()}",))
            )
        recent_visuals = tuple(
            f"  * [Camera] {item.strip()}" for item in data.recent_visuals if item.strip()
        )
        if recent_visuals:
            sections.append(RenderedContextSection("[RECENT]", recent_visuals))
        return _assemble_sections(sections, omitted_visual_noise=False)


def register_builtin_context_render_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S7 ContextRenderStrategy factories."""
    registry.register("context_render", NowFirstInvertedPyramidRenderStrategy.strategy_id, NowFirstInvertedPyramidRenderStrategy)
    registry.register("context_render", KnowledgeNotesRenderStrategy.strategy_id, KnowledgeNotesRenderStrategy)
    registry.register("context_render", StoryCompanionRenderStrategy.strategy_id, StoryCompanionRenderStrategy)
    registry.register("context_render", CameraLiveRenderStrategy.strategy_id, CameraLiveRenderStrategy)


__all__ = [
    "CameraLiveRenderStrategy",
    "ContextRenderStrategy",
    "KnowledgeNotesRenderStrategy",
    "NowFirstInvertedPyramidRenderStrategy",
    "StoryCompanionRenderStrategy",
    "register_builtin_context_render_strategies",
]
