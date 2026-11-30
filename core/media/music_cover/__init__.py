"""Host capability package for the music cover pipeline."""

from __future__ import annotations

from core.media.music_cover.audio_processing import (
    mix_vocals_and_instrumental,
    run_rvc,
    run_rvc_with_rvc_python,
    run_uvr_separation,
)
from core.media.music_cover.pipeline import (
    PipelineResult,
    format_pipeline_log,
    run_pipeline,
)
from core.media.music_cover.sources import (
    BILIBILI_HOSTS,
    MUSIC_COVER_SOURCE_ALIASES,
    YOUTUBE_HOSTS,
    LogFn,
    bilibili_search_videos,
    resolve_media_url,
    search_preview,
    youtube_search_videos,
)


__all__ = [
    "BILIBILI_HOSTS",
    "MUSIC_COVER_SOURCE_ALIASES",
    "YOUTUBE_HOSTS",
    "LogFn",
    "PipelineResult",
    "bilibili_search_videos",
    "format_pipeline_log",
    "mix_vocals_and_instrumental",
    "resolve_media_url",
    "run_pipeline",
    "run_rvc",
    "run_rvc_with_rvc_python",
    "run_uvr_separation",
    "search_preview",
    "youtube_search_videos",
]
