"""Image decoding, transcoding, reference-encoding, and prompt helpers for cloud T2I."""

from __future__ import annotations

import base64
import binascii
from io import BytesIO
import os
from pathlib import Path
import tempfile
from typing import Any

from sdk.exception.types import AppError
from sdk.host.file_io import durable_rename

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def _provider_label(provider: str) -> str:
    return str(provider or "").strip() or "Cloud"


def decode_base64_image(raw: str, *, provider: str = "Cloud") -> bytes:
    """Decode a raw base64 string or ``data:image/...;base64,...`` URI into bytes."""
    label = _provider_label(provider)
    text = str(raw or "").strip()
    if not text:
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        )
    if text.startswith("data:") and "," in text:
        _, _, text = text.partition(",")
    compact = "".join(text.split())
    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        ) from exc
    if not decoded:
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        )
    return decoded


def _transcode_to_png(image_bytes: bytes, *, provider: str = "Cloud") -> bytes:
    from PIL import Image, ImageOps

    label = _provider_label(provider)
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
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        ) from exc


def save_image_bytes(
    image_bytes: bytes,
    file_path: str | None,
    *,
    default_name: str = "temp_t2i.png",
    provider: str = "Cloud",
) -> str:
    """Atomically write generated image bytes to ``file_path`` (transcoding to PNG if needed)."""
    label = _provider_label(provider)
    if not image_bytes:
        raise AppError(
            "t2i_download_failed",
            params={"provider": label},
            fallback_message=f"{label} T2I image download failed.",
            http_status=502,
        )

    destination = (
        Path(file_path) if file_path else Path(tempfile.gettempdir()) / default_name
    )
    destination.parent.mkdir(parents=True, exist_ok=True)

    output_bytes = (
        _transcode_to_png(image_bytes, provider=label)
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
    "encode_reference_data_uri",
    "encode_reference_image",
    "merge_negative_prompt",
    "save_image_bytes",
]
