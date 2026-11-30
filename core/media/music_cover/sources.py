"""Music cover media source validation, search, and yt-dlp download helpers."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Callable, List
from urllib.parse import urlsplit, urlunsplit

import requests

from config.schema import SystemConfig
from sdk.host.path_utils import reject_control_chars, safe_existing_file_path


LogFn = Callable[[str], None]
YOUTUBE_HOSTS = {"youtube.com", "youtu.be", "youtube-nocookie.com"}
BILIBILI_HOSTS = {"bilibili.com", "b23.tv"}
MUSIC_COVER_SOURCE_ALIASES = {
    "youtube": "youtube",
    "yt": "youtube",
    "bilibili": "bilibili",
    "b站": "bilibili",
    "url": "url",
}

_HOST_RE = re.compile(r"^[A-Za-z0-9.-]+$")
_SAFE_SEARCH_RE = re.compile(r"^[\w\s.,:;!?()\[\]'\"+&/@#-]{1,200}$", re.UNICODE)


def _safe_host(host: str) -> str:
    cleaned = reject_control_chars(host, field="host").lower().rstrip(".")
    if not _HOST_RE.fullmatch(cleaned):
        raise ValueError("URL host is invalid")
    return cleaned


def _host_matches(host: str, allowed_hosts: set[str]) -> bool:
    safe_host = _safe_host(host)
    normalized_allowed = {_safe_host(item) for item in allowed_hosts}
    return any(
        safe_host == allowed or safe_host.endswith(f".{allowed}")
        for allowed in normalized_allowed
    )


def _safe_search_query(query: str) -> str:
    text = reject_control_chars(query, field="search query")
    if not _SAFE_SEARCH_RE.fullmatch(text):
        raise ValueError("search query contains unsupported characters")
    return text


def _which_yt_dlp(system_config: SystemConfig) -> str:
    exe = (system_config.music_cover_yt_dlp_exe or "").strip()
    return exe or "yt-dlp"


def _yt_dlp_environment(raw_executable: str) -> dict[str, str] | None:
    """Resolve configured yt-dlp through PATH, keeping request data off argv."""

    raw = reject_control_chars(raw_executable or "yt-dlp", field="yt-dlp executable")
    if raw in {"yt-dlp", "yt-dlp.exe"}:
        return None
    executable = safe_existing_file_path(
        raw,
        roots=[Path.cwd(), Path.home(), Path(tempfile.gettempdir())],
        field="yt-dlp executable",
    )
    if executable.name.casefold() not in {"yt-dlp", "yt-dlp.exe"}:
        raise ValueError("configured executable must be named yt-dlp or yt-dlp.exe")
    environment = os.environ.copy()
    environment["PATH"] = (
        str(executable.parent) + os.pathsep + environment.get("PATH", "")
    )
    return environment


def _validated_public_media_url(
    raw_url: str,
    *,
    allowed_hosts: set[str] | None = None,
) -> str:
    url = reject_control_chars(raw_url, field="media URL")
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("media URL must use http or https")
    if not parsed.hostname:
        raise ValueError("media URL must include a host")

    host = _safe_host(parsed.hostname)
    if allowed_hosts is not None and not _host_matches(host, allowed_hosts):
        raise ValueError("media URL host is not allowed")

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None:
        if ip.is_loopback:
            raise ValueError("media URL loopback IP is not allowed")
        if ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError("media URL special-use IP is not allowed")
        if ip.is_private:
            raise ValueError("media URL private IP is not allowed")
    elif host in {"localhost", "localhost.localdomain"}:
        raise ValueError("media URL localhost is not allowed")

    netloc = host
    if parsed.port is not None:
        netloc = f"{host}:{parsed.port}"
    return urlunsplit((parsed.scheme, netloc, parsed.path or "", parsed.query or "", ""))


def _is_allowed_media_url(raw_url: str, allowed_hosts: set[str]) -> bool:
    try:
        _validated_public_media_url(raw_url, allowed_hosts=allowed_hosts)
    except (TypeError, ValueError):
        return False
    return True


def bilibili_search_videos(query: str, limit: int = 8) -> List[dict]:
    """Search Bilibili videos via public search API."""

    url = "https://api.bilibili.com/x/web-interface/search/type"
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        ),
        "Referer": "https://www.bilibili.com/",
    }
    response = requests.get(
        url,
        params={"search_type": "video", "keyword": query, "page": 1},
        headers=headers,
        timeout=20,
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("code") != 0:
        raise RuntimeError(payload.get("message") or "B站搜索失败")
    rows = payload.get("data", {}).get("result") or []
    results: List[dict] = []
    for item in rows[:limit]:
        title = re.sub(r"<[^>]+>", "", item.get("title") or "")
        bvid = item.get("bvid")
        if not bvid:
            continue
        results.append(
            {
                "title": title,
                "bvid": bvid,
                "url": f"https://www.bilibili.com/video/{bvid}",
            }
        )
    return results


def youtube_search_videos(query: str, limit: int = 8, yt_dlp: str = "yt-dlp") -> List[dict]:
    """Search YouTube videos via yt-dlp flat playlist."""

    clamped_limit = max(1, min(int(limit), 20))
    safe_query = _safe_search_query(query)
    cmd = [
        "yt-dlp",
        "--batch-file",
        "-",
        "-j",
        "--flat-playlist",
        "--skip-download",
    ]
    proc = subprocess.run(
        cmd,
        capture_output=True,
        env=_yt_dlp_environment(yt_dlp),
        input=f"ytsearch{clamped_limit}:{safe_query}\n",
        text=True,
        timeout=180,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr or proc.stdout or "yt-dlp 搜索失败")
    results: List[dict] = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        vid = item.get("id")
        title = item.get("title") or vid
        url = item.get("url") or (f"https://www.youtube.com/watch?v={vid}" if vid else "")
        if url:
            results.append({"title": title, "id": vid, "url": url})
    return results


def _run_yt_dlp_download(
    media_url: str,
    out_dir: Path,
    yt_dlp: str,
    log: LogFn,
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    validated_url = _validated_public_media_url(media_url)
    cmd = [
        "yt-dlp",
        "--batch-file",
        "-",
        "-f",
        "bestaudio/best",
        "-x",
        "--audio-format",
        "wav",
        "--write-subs",
        "--write-auto-subs",
        "--sub-format",
        "vtt/srt/best",
        "--sub-langs",
        "all",
        "-o",
        "%(title)s.%(ext)s",
        "--no-playlist",
    ]
    log("执行下载: " + " ".join(cmd[:5]) + " ...")
    proc = subprocess.run(
        cmd,
        capture_output=True,
        cwd=out_dir,
        env=_yt_dlp_environment(yt_dlp),
        input=f"{validated_url}\n",
        text=True,
        timeout=600,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr or proc.stdout or "yt-dlp 下载失败")
    wavs = sorted(out_dir.glob("*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not wavs:
        raise FileNotFoundError("下载完成但未找到 wav，请检查 yt-dlp 与网络")
    return wavs[0]


def resolve_media_url(
    source: str,
    query: str,
    system_config: SystemConfig,
    log: LogFn,
    pick_index: int = 0,
) -> tuple[str, str]:
    """Return ``(media_url, display_title)`` for YouTube, Bilibili, or direct URL."""

    cleaned = query.strip()
    if not cleaned:
        raise ValueError("搜索词或 URL 不能为空")
    yt_dlp = _which_yt_dlp(system_config)

    if source == "url":
        return _validated_public_media_url(cleaned), cleaned

    if source == "bilibili":
        if re.fullmatch(r"BV[A-Za-z0-9]+", cleaned, re.I):
            return f"https://www.bilibili.com/video/{cleaned}", cleaned
        if _is_allowed_media_url(cleaned, BILIBILI_HOSTS):
            return _validated_public_media_url(cleaned, allowed_hosts=BILIBILI_HOSTS), cleaned
        items = bilibili_search_videos(cleaned)
        if not items:
            raise RuntimeError("B站未找到相关视频")
        picked = items[max(0, min(pick_index, len(items) - 1))]
        log(f"选用 B站: {picked['title']} ({picked['url']})")
        return picked["url"], picked["title"]

    if source == "youtube":
        if _is_allowed_media_url(cleaned, YOUTUBE_HOSTS):
            return _validated_public_media_url(cleaned, allowed_hosts=YOUTUBE_HOSTS), cleaned
        items = youtube_search_videos(cleaned, limit=8, yt_dlp=yt_dlp)
        if not items:
            raise RuntimeError("YouTube 搜索无结果")
        picked = items[max(0, min(pick_index, len(items) - 1))]
        log(f"选用 YouTube: {picked['title']} ({picked['url']})")
        return picked["url"], picked["title"]

    raise ValueError(f"未知来源: {source}")


def search_preview(
    system_config: SystemConfig,
    source: str,
    query: str,
    max_items: int = 8,
) -> str:
    """Return a human-readable search preview list for UI display."""

    cleaned = query.strip()
    if not cleaned:
        return "请输入搜索词"
    yt_dlp = _which_yt_dlp(system_config)
    lines: List[str] = []
    try:
        if source == "youtube":
            if _is_allowed_media_url(cleaned, YOUTUBE_HOSTS):
                return "当前为完整 URL，无需搜索，可直接执行流水线。"
            for index, item in enumerate(
                youtube_search_videos(cleaned, limit=max_items, yt_dlp=yt_dlp)
            ):
                lines.append(f"{index}. {item['title']}\n   {item['url']}")
        elif source == "bilibili":
            if re.fullmatch(r"BV[A-Za-z0-9]+", cleaned, re.I) or _is_allowed_media_url(
                cleaned, BILIBILI_HOSTS
            ):
                return "当前为 BV 号或完整 URL，无需搜索，可直接执行流水线。"
            for index, item in enumerate(bilibili_search_videos(cleaned, limit=max_items)):
                lines.append(f"{index}. {item['title']}\n   {item['url']}")
        else:
            return "「完整 URL」模式请直接粘贴链接并执行流水线。"
    except Exception as exc:
        return f"搜索失败: {exc}"
    return "\n\n".join(lines) if lines else "无结果"
