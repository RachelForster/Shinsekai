"""Pure-Python wire encoding and endpoint helpers shared by Fish Audio cloud and local adapters."""

from __future__ import annotations

from collections.abc import Mapping
import json
import math
import struct
from typing import Any
from urllib.parse import urlparse, urlunparse

DEFAULT_FISH_AUDIO_URL = "https://api.fish.audio"
DEFAULT_FISH_AUDIO_MODEL = "s2-pro"
FISH_AUDIO_CLOUD_HOSTS = frozenset({"api.fish.audio"})


def _encode_msgpack_into(value: Any, buf: bytearray) -> None:
    if value is None:
        buf.append(0xC0)
        return
    if isinstance(value, bool):
        buf.append(0xC3 if value else 0xC2)
        return
    if isinstance(value, int):
        if 0 <= value <= 0x7F:
            buf.append(value)
        elif -32 <= value < 0:
            buf.extend(struct.pack("b", value))
        elif 0 <= value <= 0xFF:
            buf.extend((0xCC, value))
        elif 0 <= value <= 0xFFFF:
            buf.append(0xCD)
            buf.extend(struct.pack(">H", value))
        elif 0 <= value <= 0xFFFFFFFF:
            buf.append(0xCE)
            buf.extend(struct.pack(">I", value))
        elif 0 <= value <= 0xFFFFFFFFFFFFFFFF:
            buf.append(0xCF)
            buf.extend(struct.pack(">Q", value))
        elif -128 <= value < -32:
            buf.append(0xD0)
            buf.extend(struct.pack(">b", value))
        elif -32768 <= value < -128:
            buf.append(0xD1)
            buf.extend(struct.pack(">h", value))
        elif -2147483648 <= value < -32768:
            buf.append(0xD2)
            buf.extend(struct.pack(">i", value))
        elif -9223372036854775808 <= value < -2147483648:
            buf.append(0xD3)
            buf.extend(struct.pack(">q", value))
        else:
            raise OverflowError(f"Integer out of range for MessagePack: {value}")
        return
    if isinstance(value, float):
        buf.append(0xCB)
        buf.extend(struct.pack(">d", value))
        return
    if isinstance(value, str):
        encoded = value.encode("utf-8")
        length = len(encoded)
        if length <= 31:
            buf.append(0xA0 | length)
        elif length <= 0xFF:
            buf.extend((0xD9, length))
        elif length <= 0xFFFF:
            buf.append(0xDA)
            buf.extend(struct.pack(">H", length))
        elif length <= 0xFFFFFFFF:
            buf.append(0xDB)
            buf.extend(struct.pack(">I", length))
        else:
            raise OverflowError("String too long for MessagePack")
        buf.extend(encoded)
        return
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw = bytes(value)
        length = len(raw)
        if length <= 0xFF:
            buf.extend((0xC4, length))
        elif length <= 0xFFFF:
            buf.append(0xC5)
            buf.extend(struct.pack(">H", length))
        elif length <= 0xFFFFFFFF:
            buf.append(0xC6)
            buf.extend(struct.pack(">I", length))
        else:
            raise OverflowError("Bytes object too long for MessagePack")
        buf.extend(raw)
        return
    if isinstance(value, (list, tuple)):
        length = len(value)
        if length <= 15:
            buf.append(0x90 | length)
        elif length <= 0xFFFF:
            buf.append(0xDC)
            buf.extend(struct.pack(">H", length))
        elif length <= 0xFFFFFFFF:
            buf.append(0xDD)
            buf.extend(struct.pack(">I", length))
        else:
            raise OverflowError("Sequence too long for MessagePack")
        for item in value:
            _encode_msgpack_into(item, buf)
        return
    if isinstance(value, Mapping):
        length = len(value)
        if length <= 15:
            buf.append(0x80 | length)
        elif length <= 0xFFFF:
            buf.append(0xDE)
            buf.extend(struct.pack(">H", length))
        elif length <= 0xFFFFFFFF:
            buf.append(0xDF)
            buf.extend(struct.pack(">I", length))
        else:
            raise OverflowError("Mapping too long for MessagePack")
        for key, item in value.items():
            _encode_msgpack_into(key, buf)
            _encode_msgpack_into(item, buf)
        return
    raise TypeError(f"Unsupported type for MessagePack encoding: {type(value).__name__}")


def pack_msgpack(value: Any) -> bytes:
    """Encode a Python value into MessagePack binary format using only stdlib."""
    buf = bytearray()
    _encode_msgpack_into(value, buf)
    return bytes(buf)


def resolve_fish_audio_endpoints(server_url: str | None) -> tuple[str, str, str]:
    """Return ``(base_url_with_slash, tts_endpoint, health_endpoint)``."""
    raw = str(server_url or "").strip() or DEFAULT_FISH_AUDIO_URL
    parsed = urlparse(raw)
    clean_path = parsed.path.rstrip("/")
    if clean_path.endswith("/v1/tts"):
        clean_path = clean_path[: -len("/v1/tts")]
    elif clean_path.endswith("/v1"):
        clean_path = clean_path[: -len("/v1")]
    base_url = urlunparse((parsed.scheme, parsed.netloc, clean_path, "", "", "")).rstrip("/")
    return f"{base_url}/", f"{base_url}/v1/tts", f"{base_url}/v1/health"


def parse_character_reference_ids(raw: str | Mapping[str, Any] | None) -> dict[str, str]:
    """Parse character->voice/reference mappings from dict, JSON string, or ``Name=ID`` lines."""
    if isinstance(raw, Mapping):
        return {
            name: ref_id
            for raw_name, raw_ref in raw.items()
            if (name := str(raw_name or "").strip()) and (ref_id := str(raw_ref or "").strip())
        }
    text = str(raw or "").strip()
    if not text:
        return {}
    if text.startswith("{"):
        try:
            loaded = json.loads(text)
        except json.JSONDecodeError:
            return {}
        if isinstance(loaded, Mapping):
            return parse_character_reference_ids(loaded)
        return {}
    parsed: dict[str, str] = {}
    normalized = text.replace(";", "\n").replace(",", "\n")
    for line in normalized.splitlines():
        entry = line.strip()
        if not entry:
            continue
        sep = "=" if "=" in entry else (":" if ":" in entry else "")
        if not sep:
            continue
        name, ref_id = entry.split(sep, 1)
        clean_name = name.strip()
        clean_ref = ref_id.strip()
        if clean_name and clean_ref:
            parsed[clean_name] = clean_ref
    return parsed


def normalize_prosody_speed(raw_speed: Any) -> float | None:
    """Return a clamped speech speed multiplier when it differs materially from 1.0."""
    if raw_speed is None or raw_speed == "":
        return None
    try:
        speed = float(raw_speed)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(speed):
        return None
    clamped = max(0.5, min(2.0, speed))
    return round(clamped, 3) if abs(clamped - 1.0) > 1e-3 else None
