"""Silent TTS warmup, on-demand synthesis, and voice file persistence for IM."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import re
import tempfile
import threading
from typing import Any
from uuid import uuid4

from application.ai_gateway.synthesize_tts import synthesize_gateway_tts
from application.ai_gateway.tts_runtime import resolve_tts_runtime_config, warmup_gateway_tts
from application.im.config import IM_AUDIO_EXTENSIONS, resolve_project_root_path
from application.im.protocol.wire_models import ImWarmupResultDto
from core.storage.layout import StorageLayout
from sdk.exception import AppError
from sdk.host.file_io import durable_mkdir, durable_rename
from sdk.host.path_utils import safe_child_path

_VOICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")
_THREAD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{3,64}$")
_WARMUP_LOCK = threading.Lock()
_WARMUP_IN_PROGRESS = False


@dataclass(frozen=True, slots=True)
class ImSynthesizedVoice:
    """Stored voice clip metadata returned to IM callers (without transport URLs)."""

    voice_id: str
    extension: str
    duration_ms: int


def is_tts_configured(state: Any) -> tuple[bool, str]:
    """Return whether TTS provider settings look ready without starting processes."""
    cfg_mgr = getattr(state, "config_manager", None)
    if cfg_mgr is None:
        return False, ""
    try:
        provider, _url, _kwargs, _layout, _cache_dir, _remote = resolve_tts_runtime_config(
            cfg_mgr,
            project_root=resolve_project_root_path(state),
        )
        return True, provider
    except AppError:
        return False, ""


def warmup_im_voice(state: Any, *, background: bool = True) -> dict[str, Any]:
    """Silently wake up configured TTS backend on demand with zero UI modal or console window."""
    global _WARMUP_IN_PROGRESS
    configured, provider = is_tts_configured(state)
    if not configured:
        return ImWarmupResultDto(configured=False, provider="", started=False).to_wire()

    cfg_mgr = getattr(state, "config_manager", None)
    project_root = resolve_project_root_path(state)

    def _run() -> None:
        global _WARMUP_IN_PROGRESS
        try:
            warmup_gateway_tts(config=cfg_mgr, project_root=project_root)
        except Exception:
            pass
        finally:
            with _WARMUP_LOCK:
                _WARMUP_IN_PROGRESS = False

    if not background:
        _run()
        return ImWarmupResultDto(configured=True, provider=provider, started=True).to_wire()

    with _WARMUP_LOCK:
        if _WARMUP_IN_PROGRESS:
            return ImWarmupResultDto(
                configured=True,
                provider=provider,
                started=False,
                warming=True,
            ).to_wire()
        _WARMUP_IN_PROGRESS = True
        thread = threading.Thread(target=_run, name="shinsekai-im-tts-warmup", daemon=True)
        thread.start()
    return ImWarmupResultDto(
        configured=True,
        provider=provider,
        started=True,
        warming=True,
    ).to_wire()


def should_synthesize_im_voice(
    *,
    voice_frequency: str,
    requested_type: str,
    call_mode: str = "",
    text: str = "",
    turn_index: int = 0,
) -> bool:
    """Determine whether an IM reply item should trigger silent TTS synthesis."""
    clean_text = str(text or "").strip()
    if not clean_text:
        return False
    if call_mode in {"voice", "video"}:
        return True
    freq = str(voice_frequency or "occasional").strip().lower()
    if freq == "off":
        return False
    if str(requested_type or "").strip().lower() == "voice":
        return True
    if freq == "frequent" and turn_index == 0 and len(clean_text) <= 90 and "http" not in clean_text:
        return True
    return False


def synthesize_im_voice(
    state: Any,
    *,
    thread_id: str,
    character_name: str,
    text: str,
) -> tuple[ImSynthesizedVoice | None, str]:
    """Synthesize and atomically persist an IM voice note; degrade gracefully on error."""
    cfg_mgr = getattr(state, "config_manager", None)
    if cfg_mgr is None:
        return None, "ai_gateway.tts_not_configured"
    project_root = resolve_project_root_path(state)
    try:
        result = synthesize_gateway_tts(
            config=cfg_mgr,
            text=text,
            character_name=character_name,
            output_format="wav",
            project_root=project_root,
        )
    except AppError as exc:
        return None, exc.error_code
    except Exception:
        return None, "ai_gateway.tts_synthesis_failed"

    voice_id = f"imv_{uuid4().hex[:20]}"
    ext = result.extension if result.extension in IM_AUDIO_EXTENSIONS else ".wav"
    clean_thread = str(thread_id or "").strip()
    if not _THREAD_ID_RE.fullmatch(clean_thread):
        return None, "im.thread_not_found"
    voice_dir = StorageLayout(project_root).media_dir("im_voice", clean_thread)
    durable_mkdir(voice_dir)
    target_path = safe_child_path(voice_dir, f"{voice_id}{ext}")
    with tempfile.NamedTemporaryFile(
        dir=voice_dir,
        prefix=f"{voice_id}.",
        suffix=".tmp",
        delete=False,
    ) as handle:
        tmp_path = Path(handle.name)
        handle.write(result.audio_bytes)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        durable_rename(tmp_path, target_path, replace=True)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)

    duration_sec = result.duration_seconds
    if duration_sec is None or duration_sec <= 0:
        duration_sec = max(1.0, round(len(str(text or "").strip()) / 4.5, 1))
    duration_ms = max(1000, int(round(duration_sec * 1000)))
    return ImSynthesizedVoice(voice_id=voice_id, extension=ext, duration_ms=duration_ms), ""


def resolve_im_voice_file(state: Any, thread_id: str, voice_id: str) -> Path:
    """Resolve an authorized audio clip inside ``data/im_voice/<thread_id>``."""
    clean_thread = str(thread_id or "").strip()
    clean_voice = str(voice_id or "").strip()
    if not _THREAD_ID_RE.fullmatch(clean_thread) or not _VOICE_ID_RE.fullmatch(clean_voice):
        raise AppError(
            "im.voice_not_found",
            fallback_message="Invalid voice clip identifier.",
            http_status=404,
        )
    voice_dir = StorageLayout(resolve_project_root_path(state)).media_dir("im_voice", clean_thread)
    for ext in IM_AUDIO_EXTENSIONS:
        candidate = safe_child_path(voice_dir, f"{clean_voice}{ext}")
        if candidate.is_file():
            return candidate
    raise AppError(
        "im.voice_not_found",
        params={"voiceId": clean_voice},
        fallback_message=f"IM voice clip not found: {clean_voice}",
        http_status=404,
    )


__all__ = [
    "ImSynthesizedVoice",
    "is_tts_configured",
    "resolve_im_voice_file",
    "should_synthesize_im_voice",
    "synthesize_im_voice",
    "warmup_im_voice",
]
