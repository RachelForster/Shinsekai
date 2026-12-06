"""Audio payload validation, atomic file output, reference encoding, and voice map helpers for cloud TTS."""

from __future__ import annotations

import base64
from collections.abc import Mapping
import mimetypes
import os
from pathlib import Path
import tempfile
from typing import Any

from sdk.host.file_io import durable_rename

MAX_REF_AUDIO_BYTES = 10 * 1024 * 1024
_EXT_TO_MIME = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
}
_FORMAT_TO_EXT = {
    "wav": ".wav",
    "mp3": ".mp3",
    "mpeg": ".mp3",
    "opus": ".ogg",
    "ogg": ".ogg",
    "flac": ".flac",
}


def audio_format_extension(audio_format: str | None) -> str:
    """Return canonical cached audio suffix for ``audio_format``."""
    clean = str(audio_format or "").strip().lower().lstrip(".")
    return _FORMAT_TO_EXT.get(clean, ".wav")


def write_audio_bytes(
    audio_bytes: bytes,
    file_path: str | None,
    *,
    default_name: str,
    require_riff: bool = False,
) -> str:
    """Validate synthesized audio bytes and write them atomically to ``file_path``."""
    if len(audio_bytes) < 64:
        raise RuntimeError("TTS response audio payload is too small or empty.")
    leading = audio_bytes.lstrip()[:1]
    if leading in (b"{", b"<"):
        raise RuntimeError("TTS endpoint returned text/markup instead of binary audio.")
    if require_riff and not audio_bytes.startswith(b"RIFF"):
        raise RuntimeError("TTS endpoint returned invalid or non-WAV audio payload.")

    out_path = Path(os.path.abspath(file_path or default_name))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=out_path.parent,
            prefix=f".{out_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            tmp_path = Path(handle.name)
            handle.write(audio_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        durable_rename(tmp_path, out_path, replace=True)
        tmp_path = None
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
    return str(out_path)


def encode_ref_audio_data_uri(
    ref_audio_path: str | None,
    cache: dict[tuple[str, int, int], str],
) -> str | None:
    """Read and base64-encode a local reference audio file as a ``data:`` URI."""
    raw = str(ref_audio_path or "").strip()
    if not raw:
        return None
    ref_file = Path(raw).expanduser()
    if not ref_file.is_file():
        return None
    resolved = ref_file.resolve()
    stat = resolved.stat()
    if stat.st_size <= 0 or stat.st_size > MAX_REF_AUDIO_BYTES:
        return None
    key = (resolved.as_posix(), int(stat.st_mtime_ns), int(stat.st_size))
    cached = cache.get(key)
    if cached is not None:
        return cached
    mime_type = (
        _EXT_TO_MIME.get(resolved.suffix.lower())
        or mimetypes.guess_type(resolved.name)[0]
        or "audio/wav"
    )
    encoded = base64.b64encode(resolved.read_bytes()).decode("ascii")
    data_uri = f"data:{mime_type};base64,{encoded}"
    if len(cache) >= 16:
        cache.pop(next(iter(cache)), None)
    cache[key] = data_uri
    return data_uri


def resolve_character_voice_from_map(
    kwargs: Mapping[str, Any],
    *,
    override_voice: str,
    character_voices: Mapping[str, str],
    default_voice: str,
) -> str:
    """Resolve explicit kwarg, runtime override, per-character mapping, or default voice."""
    explicit = str(kwargs.get("voice") or "").strip()
    if explicit:
        return explicit
    if override_voice:
        return override_voice
    char_name = str(kwargs.get("character_name") or "").strip()
    if char_name:
        if char_name in character_voices:
            return character_voices[char_name]
        lowered = char_name.casefold()
        for mapped_name, mapped_voice in character_voices.items():
            if mapped_name.casefold() == lowered:
                return mapped_voice
    return default_voice
