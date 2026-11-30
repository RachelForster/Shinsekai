"""Application use-case boundary for running and searching music cover jobs."""

from __future__ import annotations

from config.schema import SystemConfig
from core.media.music_cover import (
    MUSIC_COVER_SOURCE_ALIASES,
    PipelineResult,
    format_pipeline_log,
    run_pipeline,
    search_preview,
)


def resolve_music_cover_source(raw_source: object) -> str:
    """Normalize a requested music cover source alias or raise ValueError."""

    source = str(raw_source or "youtube").strip().lower()
    if source not in MUSIC_COVER_SOURCE_ALIASES:
        raise ValueError(f"Unsupported music cover source: {source}")
    return MUSIC_COVER_SOURCE_ALIASES[source]


def search_music_cover(
    system_config: SystemConfig,
    *,
    source: str,
    query: str,
    max_items: int = 8,
) -> str:
    """Run a read-only preview search for music cover sources."""

    normalized_source = resolve_music_cover_source(source)
    return search_preview(
        system_config,
        normalized_source,
        query,
        max_items=max_items,
    )


def run_music_cover(
    system_config: SystemConfig,
    *,
    source: str,
    query: str,
    pick_index: int = 0,
    skip_rvc: bool = False,
) -> PipelineResult:
    """Execute the music cover download, separation, RVC conversion, and mixing pipeline."""

    normalized_source = resolve_music_cover_source(source)
    return run_pipeline(
        system_config,
        source=normalized_source,
        query=query,
        pick_index=pick_index,
        skip_rvc=skip_rvc,
    )


def format_music_cover_log(result: PipelineResult) -> str:
    """Format a user-facing summary string from a completed ``PipelineResult``."""

    return format_pipeline_log(result)


__all__ = [
    "MUSIC_COVER_SOURCE_ALIASES",
    "PipelineResult",
    "format_music_cover_log",
    "resolve_music_cover_source",
    "run_music_cover",
    "search_music_cover",
]
