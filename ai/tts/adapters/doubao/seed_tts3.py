"""Doubao speech synthesis 3.0 (Seed-TTS 3.0): its own endpoint, body and answer.

3.0 is not a new resource ID on the 1.0/2.0 ``/api/v3/tts/unidirectional`` API. It has its own
host, puts the voice in the path, takes only ``X-Api-Key``, and streams JSON lines of
``{"event": "audio", "audio": <base64>}``. Official 3.0 voices and voices cloned for 3.0 both
use it, and it reads inline tags such as ``[sighs]`` (2.0 cloned voices read them out loud).
"""

from __future__ import annotations

import base64
import binascii
import io
import json
from typing import Any
from urllib.parse import quote
import wave

TTS3_BASE_URL = "https://voice.cn-beijing.volces.com/api/v3/text-to-speech"
TTS3_DEFAULT_MODEL_ID = "doubao-seed-tts-3.0"
TTS3_MODEL_PREFIXES: tuple[str, ...] = ("seed-tts-3", "doubao-seed-tts-3")


def is_tts3_model(model: str) -> bool:
    """Whether ``model`` (the adapter's resource ID / model field) names Seed-TTS 3.0."""
    return str(model or "").strip().lower().startswith(TTS3_MODEL_PREFIXES)


def tts3_model_id(model: str) -> str:
    clean = str(model or "").strip()
    return clean if clean.lower().startswith("doubao-") else TTS3_DEFAULT_MODEL_ID


def tts3_url(voice: str) -> str:
    return f"{TTS3_BASE_URL}/{quote(str(voice or '').strip(), safe='')}/streaming"


def tts3_wire_format(response_format: str) -> str:
    """3.0 sends mp3, pcm or ogg_opus; a wav file is made from pcm."""
    fmt = str(response_format or "mp3").lower()
    return "pcm" if fmt == "wav" else fmt


def build_tts3_payload(
    text: str,
    *,
    model: str,
    response_format: str,
    sample_rate: int,
    speed_factor: float,
    instruct: str,
    inline_tags: bool,
    pitch: int = 0,
    volume: float = 1.0,
    similarity_boost: bool = False,
    fidelity_boost: bool = False,
    session_id: str = "",
) -> dict[str, Any]:
    wire = tts3_wire_format(response_format)
    output: dict[str, Any] = {"format": wire, "sample_rate": 48000 if wire == "ogg_opus" else int(sample_rate)}
    if wire != "pcm":
        output["bit_rate"] = 64000
    settings: dict[str, Any] = {
        "speed": round(max(0.5, min(2.0, float(speed_factor))), 2),
        "volume": round(max(0.5, min(2.0, float(volume))), 2),
        "pitch": max(-12, min(12, int(pitch))),
        "fidelity_boost": bool(fidelity_boost),
    }
    if similarity_boost:
        settings["similarity_boost"] = True
    if instruct:
        settings["instructions"] = [instruct]
    payload: dict[str, Any] = {
        "text": text,
        "model_id": tts3_model_id(model),
        "output_format": output,
        "voice_settings": settings,
        "enable_inline_tag": bool(inline_tags),
    }
    if session_id:
        payload["session_id"] = session_id
    return payload


def decode_tts3_body(raw: bytes, *, max_bytes: int) -> tuple[bytes, str | None]:
    """Return ``(audio, error_code)`` from a 3.0 answer of JSON lines.

    Raises ``OverflowError`` when the decoded audio would pass ``max_bytes``.
    """
    chunks: list[bytes] = []
    total = 0
    error_code: str | None = None
    for raw_line in raw.split(b"\n"):
        line = raw_line.decode("utf-8", errors="replace").strip()
        if line.startswith("data:"):
            line = line[5:].strip()
        if not line:
            continue
        try:
            packet = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(packet, dict):
            continue
        event = packet.get("event")
        if event == "audio" and isinstance(packet.get("audio"), str):
            try:
                chunk = base64.b64decode(packet["audio"])
            except (ValueError, binascii.Error):
                continue
            total += len(chunk)
            if total > max_bytes:
                raise OverflowError
            chunks.append(chunk)
        elif event == "final":
            break
        elif event == "error" or "error" in packet:
            error = packet.get("error")
            code = error.get("code") or error.get("type") if isinstance(error, dict) else None
            error_code = str(code or "error")
    return b"".join(chunks), error_code


def pcm_to_wav(pcm: bytes, sample_rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(int(sample_rate))
        writer.writeframes(pcm)
    return out.getvalue()


__all__ = [
    "TTS3_BASE_URL",
    "TTS3_DEFAULT_MODEL_ID",
    "TTS3_MODEL_PREFIXES",
    "build_tts3_payload",
    "decode_tts3_body",
    "is_tts3_model",
    "pcm_to_wav",
    "tts3_model_id",
    "tts3_url",
    "tts3_wire_format",
]
