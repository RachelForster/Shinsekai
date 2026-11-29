"""End-to-end music cover orchestration and manifest emission."""

from __future__ import annotations

import json
import re
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional

from config.schema import SystemConfig
from core.media.music_cover.audio_processing import (
    mix_vocals_and_instrumental,
    run_rvc,
    run_uvr_separation,
)
from core.media.music_cover.sources import (
    LogFn,
    _run_yt_dlp_download,
    _which_yt_dlp,
    resolve_media_url,
)


def _slug(text: str, max_len: int = 80) -> str:
    normalized = unicodedata.normalize("NFKD", text)
    cleaned = re.sub(r"[^\w\s\-_.]", "", normalized, flags=re.UNICODE)
    collapsed = re.sub(r"\s+", "_", cleaned.strip())
    return (collapsed or "track")[:max_len]


@dataclass
class PipelineResult:
    """Output paths produced by one music cover pipeline execution."""

    job_dir: Path
    source_audio: Path
    vocals_path: Path
    instrumental_path: Path
    converted_vocals: Optional[Path]
    final_mix: Path
    subtitles: List[Path] = field(default_factory=list)
    manifest: Optional[Path] = None


def run_pipeline(
    system_config: SystemConfig,
    *,
    source: str,
    query: str,
    pick_index: int = 0,
    skip_rvc: bool = False,
    log: Optional[LogFn] = None,
) -> PipelineResult:
    """Download audio, separate vocals/instrumental, convert vocals via RVC, and mix."""

    lines: List[str] = []

    def _log(msg: str) -> None:
        lines.append(msg)
        if log:
            log(msg)

    work_root = Path(system_config.music_cover_work_dir or "./data/music_cover").resolve()
    ts = int(time.time())
    media_url, title = resolve_media_url(source, query, system_config, _log, pick_index=pick_index)
    job_dir = work_root / f"{_slug(title)}_{ts}"
    dl_dir = job_dir / "download"
    sep_dir = job_dir / "separated"
    rvc_dir = job_dir / "rvc_out"
    final_path = job_dir / "final_mix.wav"

    yt_dlp = _which_yt_dlp(system_config)
    _log(f"工作目录: {job_dir}")
    audio_path = _run_yt_dlp_download(media_url, dl_dir, yt_dlp, _log)

    subs = list(dl_dir.glob("*.vtt")) + list(dl_dir.glob("*.srt"))
    _log(f"字幕/歌词文件: {len(subs)} 个")

    vocals_path, inst_path = run_uvr_separation(system_config, audio_path, sep_dir, _log)

    if skip_rvc:
        conv_vocals = vocals_path
        _log("已跳过 RVC，使用分离后人声直接合成")
    else:
        conv_vocals_path = rvc_dir / "vocals_converted.wav"
        run_rvc(system_config, vocals_path, conv_vocals_path, _log)
        conv_vocals = conv_vocals_path

    mix_vocals_and_instrumental(conv_vocals, inst_path, final_path, system_config, _log)

    manifest = job_dir / "manifest.json"
    manifest_data = {
        "title": title,
        "media_url": media_url,
        "source_audio": str(audio_path),
        "vocals": str(vocals_path),
        "instrumental": str(inst_path),
        "converted_vocals": str(conv_vocals) if conv_vocals else None,
        "final_mix": str(final_path),
        "subtitles": [str(p) for p in subs],
        "log": lines,
    }
    manifest.write_text(json.dumps(manifest_data, ensure_ascii=False, indent=2), encoding="utf-8")

    return PipelineResult(
        job_dir=job_dir,
        source_audio=audio_path,
        vocals_path=vocals_path,
        instrumental_path=inst_path,
        converted_vocals=conv_vocals if not skip_rvc else None,
        final_mix=final_path,
        subtitles=subs,
        manifest=manifest,
    )


def format_pipeline_log(result: PipelineResult) -> str:
    """Format a compact summary string of produced pipeline outputs."""

    parts = [
        f"成品: {result.final_mix}",
        f"清单: {result.manifest}" if result.manifest else "清单: (无)",
        f"原曲 wav: {result.source_audio}",
        f"人声: {result.vocals_path}",
        f"伴奏: {result.instrumental_path}",
    ]
    if result.subtitles:
        parts.append("字幕: " + ", ".join(str(p) for p in result.subtitles[:5]))
        if len(result.subtitles) > 5:
            parts.append(f"... 等共 {len(result.subtitles)} 个")
    return "\n".join(parts)
