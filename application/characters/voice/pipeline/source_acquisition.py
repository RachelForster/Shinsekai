"""Unified voice source acquisition (SSRF-hardened direct audio URLs, local files, or video compilations)."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
import os
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import urlparse

import requests

from application.characters.voice.pipeline.bilibili_search import (
    DEFAULT_HTTP_UA,
    search_bilibili_voice_urls,
)
from application.characters.voice.pipeline.wav_acoustics import (
    SLICE_SAMPLE_RATE,
    WavAcoustics,
    analyze_wav_acoustics,
)
from application.characters.voice.pipeline.yt_dlp_extractor import (
    DIRECT_AUDIO_SUFFIXES,
    LOCAL_SOURCE_SUFFIXES,
    LOCAL_VIDEO_SOURCE_SUFFIXES,
    ensure_yt_dlp_binary,
    extract_audio_with_yt_dlp,
)
from application.media.resource_paths import MediaResourcePaths
from core.packaging.vn_export_media import find_ffmpeg
from sdk.host.path_utils import safe_existing_path
from sdk.host.url_safety import open_public_http_stream, validate_public_http_url


_URI_SCHEME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*://")


@dataclass(frozen=True, slots=True)
class AcquiredVoiceSources:
    files: tuple[Path, ...]
    resolved_sources: tuple[str, ...]
    needs_uvr_by_default: bool
    yt_dlp_used: bool


class VoiceSourceAcquisitionError(RuntimeError):
    """Local voice-source extraction failed; `error_code` stays stable for callers."""

    error_code = "AUDIO_EXTRACTION_FAILED"


class FfmpegUnavailableError(VoiceSourceAcquisitionError):
    """No ffmpeg executable could be located for local video extraction."""

    error_code = "FFMPEG_NOT_FOUND"


class MissingAudioTrackError(VoiceSourceAcquisitionError):
    """ffmpeg confirmed the container carries no audio stream, or demuxed nothing."""

    error_code = "NO_AUDIO_TRACK"


def validate_external_http_url(url: str, *, resolve_dns: bool = True) -> str:
    """Validate an external HTTP(S) URL and reject loopback, private, link-local, or reserved hosts/IPs."""
    validated, _records = validate_public_http_url(url, resolve_dns=resolve_dns)
    return validated


def _has_uri_scheme(value: str) -> bool:
    return bool(_URI_SCHEME_RE.match(str(value or "").strip()))


def _looks_like_direct_audio_url(url: str) -> bool:
    parsed = urlparse(url)
    suffix = Path(parsed.path).suffix.lower()
    return suffix in DIRECT_AUDIO_SUFFIXES


def _download_direct_audio_url(
    url: str,
    dest_dir: Path,
    index: int,
    *,
    check_cancelled: Callable[[], None],
) -> Path | None:
    """Attempt direct HTTP audio download with hop-by-hop public IP validation; return None if HTML."""
    session = requests.Session()
    session.headers.update({"User-Agent": DEFAULT_HTTP_UA})
    try:
        with open_public_http_stream(session, url, timeout=45.0) as (final_url, resp):
            resp.raise_for_status()
            suffix = Path(urlparse(final_url).path).suffix.lower()
            content_type = str(resp.headers.get("Content-Type") or "").lower()
            is_audio_ct = content_type.startswith("audio/") or content_type in {
                "application/ogg",
                "application/octet-stream",
            }
            if "text/html" in content_type:
                return None
            if suffix not in DIRECT_AUDIO_SUFFIXES and not is_audio_ct:
                return None

            ext = suffix if suffix in DIRECT_AUDIO_SUFFIXES else ".wav"
            target = dest_dir / f"direct_{index:03d}{ext}"
            total_bytes = 0
            max_bytes = 250 * 1024 * 1024
            try:
                with open(target, "wb") as out_f:
                    for chunk in resp.iter_content(chunk_size=128 * 1024):
                        check_cancelled()
                        if not chunk:
                            continue
                        total_bytes += len(chunk)
                        if total_bytes > max_bytes:
                            raise ValueError(f"音频文件超过大小上限（250MB）：{final_url}")
                        out_f.write(chunk)
            except BaseException:
                target.unlink(missing_ok=True)
                raise
            if total_bytes <= 44:
                target.unlink(missing_ok=True)
                raise ValueError(f"下载到的音频文件为空：{final_url}")
            return target
    finally:
        session.close()


def _default_run_subprocess(label: str, command: Sequence[str]) -> None:
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    completed = subprocess.run(
        list(command),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
    )
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise RuntimeError(f"{label}失败：{detail[:600] or completed.returncode}")


def _can_map_streams(
    ffmpeg_bin: str,
    video_path: Path,
    *,
    streams: str,
    run_subprocess: Callable[[str, Sequence[str]], None],
) -> bool:
    """Return True when ffmpeg can demux `streams` from the container without decoding."""
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(video_path),
        "-map",
        streams,
        "-c",
        "copy",
        "-t",
        "1",
        "-f",
        "null",
        "-",
    ]
    try:
        run_subprocess("ffmpeg 流探测", cmd)
    except (RuntimeError, OSError):
        return False
    return True


def _extract_audio_from_video(
    video_path: Path,
    target: Path,
    *,
    project_root: Path,
    gsv_root: Path | None,
    run_subprocess: Callable[[str, Sequence[str]], None],
    max_seconds: int = 0,
    on_log: Callable[[str], None] | None = None,
) -> WavAcoustics:
    """Demux a local video's audio track into mono WAV and measure it for UVR5/ASR."""
    log = on_log or (lambda _msg: None)
    search_roots = tuple(
        root
        for root in (project_root, gsv_root, gsv_root / "runtime" if gsv_root else None)
        if root is not None
    )
    ffmpeg_bin = find_ffmpeg(search_roots)
    if ffmpeg_bin is None:
        raise FfmpegUnavailableError(
            "未检测到 ffmpeg，无法从视频提取音轨。请安装 ffmpeg 并加入 PATH，"
            "或将其放入 GPT-SoVITS 目录后重试。"
        )

    target.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(video_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(SLICE_SAMPLE_RATE),
        "-acodec",
        "pcm_s16le",
    ]
    if max_seconds > 0:
        cmd.extend(["-t", str(max_seconds)])
    cmd.append(str(target))
    try:
        run_subprocess("ffmpeg 音轨提取", cmd)
    except (RuntimeError, OSError) as exc:
        target.unlink(missing_ok=True)
        # Decide by exit code instead of parsing ffmpeg's wording: the container is readable
        # but has no mappable audio stream exactly when `-map 0` succeeds and `-map 0:a:0`
        # does not. Anything else is a genuine extraction failure, not a silent video.
        container_readable = _can_map_streams(
            ffmpeg_bin, video_path, streams="0", run_subprocess=run_subprocess
        )
        if container_readable and not _can_map_streams(
            ffmpeg_bin, video_path, streams="0:a:0", run_subprocess=run_subprocess
        ):
            raise MissingAudioTrackError(
                f"提取音频总长度为0，请检查视频：{video_path.name}"
            ) from None
        raise VoiceSourceAcquisitionError(
            f"ffmpeg 音轨提取失败（{video_path.name}）：{str(exc).strip()[:300] or '原因未知'}"
        ) from None

    acoustics = analyze_wav_acoustics(target)
    if acoustics is None or acoustics.duration_seconds <= 0.0:
        target.unlink(missing_ok=True)
        raise MissingAudioTrackError(f"提取音频总长度为0，请检查视频：{video_path.name}")
    if max_seconds > 0 and acoustics.duration_seconds >= max_seconds - 1.0:
        log(f"视频超过 {max_seconds} 秒上限，仅提取前 {max_seconds} 秒音轨：{video_path.name}")
    return acoustics


def acquire_voice_sources(
    *,
    sources: Sequence[str],
    query: str = "",
    raw_dir: Path,
    project_root: Path,
    gsv_root: Path | None,
    allowed_roots: Iterable[Path] = (),
    max_download_seconds: int = 180,
    on_log: Callable[[str], None] | None = None,
    check_cancelled: Callable[[], None] | None = None,
    run_subprocess: Callable[[str, Sequence[str]], None] | None = None,
) -> AcquiredVoiceSources:
    """Download or stage character voice audio files into `raw_dir`."""
    log = on_log or (lambda _msg: None)
    check = check_cancelled or (lambda: None)
    raw_dir.mkdir(parents=True, exist_ok=True)

    normalized_sources = [str(item or "").strip() for item in sources if str(item or "").strip()]
    cleaned_query = str(query or "").strip()

    if not normalized_sources and not cleaned_query:
        raise ValueError("请提供角色语音来源链接/路径（sources）或搜索关键词（query）。")

    if not normalized_sources and cleaned_query:
        log(f"正在检索角色语音来源：{cleaned_query}")
        found_urls = search_bilibili_voice_urls(cleaned_query, max_results=1)
        if found_urls:
            log(f"已匹配到语音视频：{found_urls[0]}")
            normalized_sources = found_urls
        else:
            search_kw = (
                cleaned_query
                if any(k in cleaned_query for k in ("语音", "台词"))
                else f"{cleaned_query} 语音合集"
            )
            normalized_sources = [f"bilisearch1:{search_kw}"]

    roots = MediaResourcePaths(
        project_root, file_access_roots=tuple(allowed_roots)
    ).file_access_roots
    runner = run_subprocess or _default_run_subprocess

    collected_files: list[Path] = []
    resolved_labels: list[str] = []
    needs_uvr = False
    yt_dlp_used = False
    yt_dlp_bin: Path | None = None

    for idx, spec in enumerate(normalized_sources, start=1):
        check()
        if spec.startswith(("bilisearch", "ytsearch")):
            if yt_dlp_bin is None:
                yt_dlp_bin = ensure_yt_dlp_binary(
                    project_root, gsv_root, on_log=log, check_cancelled=check
                )
            extracted = extract_audio_with_yt_dlp(
                yt_dlp_bin,
                spec,
                raw_dir,
                idx,
                gsv_root=gsv_root,
                max_download_seconds=max_download_seconds,
                run_subprocess=runner,
            )
            collected_files.extend(extracted)
            resolved_labels.append(spec)
            needs_uvr = True
            yt_dlp_used = True
            continue

        if _has_uri_scheme(spec):
            validated = validate_external_http_url(spec)
            if _looks_like_direct_audio_url(validated):
                direct_file = _download_direct_audio_url(
                    validated, raw_dir, idx, check_cancelled=check
                )
                if direct_file is not None:
                    collected_files.append(direct_file)
                    resolved_labels.append(validated)
                    continue

            if yt_dlp_bin is None:
                yt_dlp_bin = ensure_yt_dlp_binary(
                    project_root, gsv_root, on_log=log, check_cancelled=check
                )
            extracted = extract_audio_with_yt_dlp(
                yt_dlp_bin,
                validated,
                raw_dir,
                idx,
                gsv_root=gsv_root,
                max_download_seconds=max_download_seconds,
                run_subprocess=runner,
            )
            collected_files.extend(extracted)
            resolved_labels.append(validated)
            needs_uvr = True
            yt_dlp_used = True
            continue

        local_path = safe_existing_path(spec, roots=roots, field="voiceSource")
        if local_path.is_dir():
            local_audio = sorted(
                (
                    p
                    for p in local_path.iterdir()
                    if p.is_file() and p.suffix.lower() in LOCAL_SOURCE_SUFFIXES and p.stat().st_size > 44
                ),
                key=lambda item: item.name,
            )
            if not local_audio:
                raise ValueError(f"本地音频/视频目录中未找到有效文件：{local_path}")
            for sub_idx, src_file in enumerate(local_audio, start=1):
                suffix = src_file.suffix.lower()
                if suffix in LOCAL_VIDEO_SOURCE_SUFFIXES:
                    dst = raw_dir / f"local_{idx:02d}_{sub_idx:03d}.wav"
                    log(f"正在从视频提取音轨：{src_file.name}")
                    acoustics = _extract_audio_from_video(
                        src_file,
                        dst,
                        project_root=project_root,
                        gsv_root=gsv_root,
                        run_subprocess=runner,
                        max_seconds=max_download_seconds,
                        on_log=log,
                    )
                    log(f"已提取 {src_file.name}：音频总长 {acoustics.duration_seconds:.1f} 秒")
                else:
                    dst = raw_dir / f"local_{idx:02d}_{sub_idx:03d}{src_file.suffix.lower()}"
                    shutil.copy2(src_file, dst)
                    acoustics = analyze_wav_acoustics(dst)
                collected_files.append(dst)
                if acoustics is None or acoustics.duration_seconds > 25.0:
                    needs_uvr = True
            resolved_labels.append(str(local_path))
        elif local_path.is_file():
            suffix = local_path.suffix.lower()
            if suffix not in LOCAL_SOURCE_SUFFIXES:
                raise ValueError(f"不支持的本地音频/视频格式：{local_path.name}")
            if suffix in LOCAL_VIDEO_SOURCE_SUFFIXES:
                dst = raw_dir / f"local_{idx:03d}.wav"
                log(f"正在从视频提取音轨：{local_path.name}")
                acoustics = _extract_audio_from_video(
                    local_path,
                    dst,
                    project_root=project_root,
                    gsv_root=gsv_root,
                    run_subprocess=runner,
                    max_seconds=max_download_seconds,
                    on_log=log,
                )
                log(f"已提取 {local_path.name}：音频总长 {acoustics.duration_seconds:.1f} 秒")
            else:
                dst = raw_dir / f"local_{idx:03d}{local_path.suffix.lower()}"
                shutil.copy2(local_path, dst)
                acoustics = analyze_wav_acoustics(dst)
            collected_files.append(dst)
            if acoustics is None or acoustics.duration_seconds > 25.0:
                needs_uvr = True
            resolved_labels.append(str(local_path))
        else:
            raise FileNotFoundError(f"找不到本地音频来源：{spec}")

    if not collected_files:
        raise RuntimeError("未能获取到任何可用的角色语音文件。")

    return AcquiredVoiceSources(
        files=tuple(collected_files),
        resolved_sources=tuple(resolved_labels),
        needs_uvr_by_default=needs_uvr,
        yt_dlp_used=yt_dlp_used,
    )
