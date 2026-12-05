"""Shared HTTP, payload normalization, and atomic image I/O helpers for cloud T2I adapters."""

from __future__ import annotations

import base64
from collections.abc import Callable, Mapping
from io import BytesIO
import os
from pathlib import Path
import tempfile
from typing import Any

import requests

from sdk.host.file_io import durable_rename

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def normalize_base_url(
    base_url: str,
    default_url: str,
    *,
    strip_suffixes: tuple[str, ...] = (),
) -> str:
    """Normalize a cloud API base URL, stripping trailing slashes and endpoint suffixes."""
    cleaned = str(base_url or "").strip().rstrip("/")
    if not cleaned:
        return str(default_url).strip().rstrip("/")

    normalized_suffixes = tuple(
        s.strip().rstrip("/") for s in strip_suffixes if str(s or "").strip()
    )
    changed = True
    while changed and cleaned:
        changed = False
        lowered = cleaned.lower()
        for suffix in normalized_suffixes:
            if lowered.endswith(suffix.lower()):
                cleaned = cleaned[: len(cleaned) - len(suffix)].rstrip("/")
                changed = True
                break

    return cleaned or str(default_url).strip().rstrip("/")


def decode_base64_image(raw: str) -> bytes:
    """Decode a raw base64 string or ``data:image/...;base64,...`` URI into bytes."""
    text = str(raw or "").strip()
    if not text:
        raise ValueError("Base64 image payload is empty.")
    if text.startswith("data:") and "," in text:
        _, _, text = text.partition(",")
    decoded = base64.b64decode(text.strip())
    if not decoded:
        raise ValueError("Decoded image payload is empty.")
    return decoded


def extract_api_error_message(response: Any) -> str:
    """Extract a concise provider error description without exposing credentials."""
    try:
        payload = response.json()
    except Exception:
        payload = None

    if isinstance(payload, Mapping):
        error = payload.get("error")
        if isinstance(error, Mapping):
            for key in ("message", "msg", "detail", "code"):
                value = str(error.get(key) or "").strip()
                if value:
                    return value[:300]
        elif isinstance(error, str) and error.strip():
            return error.strip()[:300]

        for key in ("message", "detail", "msg"):
            value = str(payload.get(key) or "").strip()
            if value:
                return value[:300]

        base_resp = payload.get("base_resp")
        if isinstance(base_resp, Mapping):
            status_msg = str(base_resp.get("status_msg") or "").strip()
            if status_msg:
                return status_msg[:300]

    raw_text = str(getattr(response, "text", "") or "").strip()
    return raw_text[:300] if raw_text else "Unknown API error"


def parse_api_json_response(response: Any, provider: str) -> dict[str, Any]:
    """Validate an HTTP response from a cloud T2I API and return its JSON mapping."""
    status_code = getattr(response, "status_code", 200)
    ok = getattr(response, "ok", None)
    is_error = (isinstance(status_code, int) and status_code >= 400) or (ok is False)
    if is_error:
        detail = extract_api_error_message(response)
        raise RuntimeError(f"{provider} T2I request failed (HTTP {status_code}): {detail}")

    try:
        data = response.json()
    except Exception as exc:
        raise RuntimeError(f"{provider} T2I returned invalid JSON response.") from exc

    if not isinstance(data, dict):
        raise RuntimeError(f"{provider} T2I returned unexpected payload type.")
    return data


def download_image_bytes(
    url: str,
    *,
    timeout: float = 120.0,
    headers: Mapping[str, str] | None = None,
    get_fn: Callable[..., Any] | None = None,
) -> bytes:
    """Download generated image bytes from a temporary provider URL."""
    clean_url = str(url or "").strip()
    if not clean_url:
        raise ValueError("Image download URL cannot be empty.")
    getter = get_fn or requests.get
    req_kwargs: dict[str, Any] = {"timeout": timeout}
    if headers:
        req_kwargs["headers"] = dict(headers)
    response = getter(clean_url, **req_kwargs)
    status_code = getattr(response, "status_code", 200)
    ok = getattr(response, "ok", None)
    if (isinstance(status_code, int) and status_code >= 400) or (ok is False):
        detail = extract_api_error_message(response)
        raise RuntimeError(
            f"Failed to download generated image (HTTP {status_code}): {detail}"
        )
    content = getattr(response, "content", b"")
    if not content:
        raise RuntimeError("Downloaded image response is empty.")
    return bytes(content)


def _transcode_to_png(image_bytes: bytes) -> bytes:
    from PIL import Image, ImageOps

    try:
        with Image.open(BytesIO(image_bytes)) as img:
            transposed = ImageOps.exif_transpose(img)
            if transposed.mode in {"CMYK", "YCbCr"}:
                transposed = transposed.convert("RGB")
            elif transposed.mode == "P" and "transparency" in transposed.info:
                transposed = transposed.convert("RGBA")
            buf = BytesIO()
            transposed.save(buf, format="PNG")
            return buf.getvalue()
    except Exception as exc:
        raise RuntimeError("Response did not contain a valid image.") from exc


def save_image_bytes(
    image_bytes: bytes,
    file_path: str | None,
    *,
    default_name: str = "temp_t2i.png",
) -> str:
    """Atomically write generated image bytes to ``file_path`` (transcoding to PNG if needed)."""
    if not image_bytes:
        raise ValueError("Image payload cannot be empty.")

    destination = (
        Path(file_path) if file_path else Path(tempfile.gettempdir()) / default_name
    )
    destination.parent.mkdir(parents=True, exist_ok=True)

    output_bytes = (
        _transcode_to_png(image_bytes)
        if destination.suffix.lower() == ".png" and not image_bytes.startswith(_PNG_MAGIC)
        else image_bytes
    )

    temp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=destination.parent,
            prefix=".t2i_",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            temp_path = Path(tmp.name)
            tmp.write(output_bytes)
            tmp.flush()
            os.fsync(tmp.fileno())
        durable_rename(temp_path, destination, replace=True)
    except Exception:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
        raise

    return str(destination.resolve())


def encode_reference_image(path: str | Path) -> tuple[str, str, bytes]:
    """Read a local reference image and return ``(mime_type, base64_ascii, raw_bytes)``."""
    raw = Path(path).read_bytes()
    if raw.startswith(_PNG_MAGIC):
        mime = "image/png"
    elif raw[:3] == b"\xff\xd8\xff":
        mime = "image/jpeg"
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raw = _transcode_to_png(raw)
        mime = "image/png"
    encoded = base64.b64encode(raw).decode("ascii")
    return mime, encoded, raw


def encode_reference_data_uri(path: str | Path) -> str:
    """Encode a local reference image as a ``data:image/...;base64,...`` URI."""
    mime, encoded, _ = encode_reference_image(path)
    return f"data:{mime};base64,{encoded}"


def merge_negative_prompt(prompt: str, negative_prompt: Any) -> str:
    """Append a non-empty negative prompt clause for providers without a native field."""
    neg = str(negative_prompt or "").strip()
    if not neg:
        return prompt
    return f"{prompt}\nAvoid: {neg}"


def clamp_seed(seed: Any, *, max_value: int = 2_147_483_647) -> int | None:
    """Normalize an optional seed into ``[0, max_value]`` for provider API constraints."""
    if seed is None or isinstance(seed, bool):
        return None
    try:
        parsed = int(seed)
    except (TypeError, ValueError):
        return None
    if parsed < 0:
        return None
    return parsed % (max_value + 1)


__all__ = [
    "clamp_seed",
    "decode_base64_image",
    "download_image_bytes",
    "encode_reference_data_uri",
    "encode_reference_image",
    "extract_api_error_message",
    "merge_negative_prompt",
    "normalize_base_url",
    "parse_api_json_response",
    "save_image_bytes",
]
