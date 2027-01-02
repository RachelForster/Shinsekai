"""PNG chunk extraction and base64/text payload decoders for Character Cards."""

from __future__ import annotations

import base64
import binascii
import codecs
import json
import re
import struct
from typing import Any
import zlib

from sdk.exception import AppError

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
MAX_PNG_TEXT_DECOMPRESSED_BYTES = 16 * 1024 * 1024
MAX_PNG_TOTAL_TEXT_BYTES = 64 * 1024 * 1024
MAX_PNG_TEXT_CHUNKS = 256
MAX_DATA_IMAGE_BYTES = 32 * 1024 * 1024

_DATA_IMAGE_URI_RE = re.compile(
    r"^data:image/([a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$",
    re.DOTALL,
)
_SUPPORTED_DATA_IMAGE_SUBTYPES = frozenset({"png", "jpg", "webp", "gif", "apng", "avif", "bmp"})


def _is_card_text_keyword(keyword: str) -> bool:
    lower = keyword.lower()
    return lower in {"ccv3", "chara"} or lower.startswith("chara-ext-asset_:")


def _safe_zlib_decompress(
    compressed: bytes,
    *,
    filename: str,
    max_bytes: int = MAX_PNG_TEXT_DECOMPRESSED_BYTES,
) -> bytes:
    if max_bytes <= 0:
        raise AppError(
            "character_card_invalid_png",
            {"filename": filename},
            fallback_message=f"PNG metadata exceeds maximum size in {filename}",
        )
    decompressor = zlib.decompressobj()
    try:
        output = decompressor.decompress(compressed, max_bytes + 1)
        if len(output) > max_bytes or decompressor.unconsumed_tail:
            raise AppError(
                "character_card_invalid_png",
                {"filename": filename},
                fallback_message=f"PNG metadata exceeds maximum size in {filename}",
            )
        tail = decompressor.flush()
    except zlib.error as exc:
        raise AppError(
            "character_card_invalid_png",
            {"filename": filename},
            fallback_message=f"Invalid PNG metadata in {filename}",
        ) from exc
    if len(output) + len(tail) > max_bytes:
        raise AppError(
            "character_card_invalid_png",
            {"filename": filename},
            fallback_message=f"PNG metadata exceeds maximum size in {filename}",
        )
    return output + tail


def _store_png_chunk_value(chunks: dict[str, bytes], keyword: str, value: bytes) -> None:
    lower = keyword.lower()
    if lower in {"ccv3", "chara"}:
        chunks[lower] = value
    elif lower.startswith("chara-ext-asset_:"):
        suffix = keyword[len("chara-ext-asset_:") :]
        chunks[f"chara-ext-asset_:{suffix}"] = value
        chunks[f"chara-ext-asset_:{suffix.lower()}"] = value


def extract_png_text_chunks(png_bytes: bytes, *, filename: str = "") -> dict[str, bytes]:
    """Parse character card ``tEXt``, ``zTXt``, and ``iTXt`` chunks from a PNG byte buffer."""
    if len(png_bytes) < len(PNG_SIGNATURE) or png_bytes[:8] != PNG_SIGNATURE:
        raise AppError(
            "character_card_invalid_png",
            {"filename": filename},
            fallback_message=f"Invalid PNG signature: {filename}",
        )

    chunks: dict[str, bytes] = {}
    pos = 8
    total_len = len(png_bytes)
    saw_iend = False
    card_chunk_count = 0
    total_text_bytes = 0

    def _next_budget() -> int:
        nonlocal card_chunk_count
        card_chunk_count += 1
        if card_chunk_count > MAX_PNG_TEXT_CHUNKS:
            raise AppError(
                "character_card_invalid_png",
                {"filename": filename},
                fallback_message=f"Too many PNG metadata chunks in {filename}",
            )
        return min(MAX_PNG_TEXT_DECOMPRESSED_BYTES, MAX_PNG_TOTAL_TEXT_BYTES - total_text_bytes)

    def _record_value(keyword: str, value: bytes, chunk_limit: int) -> None:
        nonlocal total_text_bytes
        if len(value) > chunk_limit:
            raise AppError(
                "character_card_invalid_png",
                {"filename": filename},
                fallback_message=f"PNG metadata exceeds maximum size in {filename}",
            )
        total_text_bytes += len(value)
        _store_png_chunk_value(chunks, keyword, value)

    while pos < total_len:
        if pos + 12 > total_len:
            raise AppError(
                "character_card_invalid_png",
                {"filename": filename},
                fallback_message=f"Truncated PNG chunk header in {filename}",
            )
        length, ctype = struct.unpack(">I4s", png_bytes[pos : pos + 8])
        end_data = pos + 8 + length
        end_crc = end_data + 4
        if end_crc > total_len:
            raise AppError(
                "character_card_invalid_png",
                {"filename": filename},
                fallback_message=f"Truncated PNG chunk body in {filename}",
            )
        data = png_bytes[pos + 8 : end_data]
        pos = end_crc

        if ctype == b"IEND":
            saw_iend = True
            break
        if ctype == b"tEXt":
            sep = data.find(b"\x00")
            if sep > 0:
                keyword = data[:sep].decode("latin-1", errors="replace").strip()
                if not _is_card_text_keyword(keyword):
                    continue
                chunk_limit = _next_budget()
                _record_value(keyword, data[sep + 1 :], chunk_limit)
        elif ctype == b"zTXt":
            sep = data.find(b"\x00")
            if sep > 0 and sep + 2 <= len(data) and data[sep + 1] == 0:
                keyword = data[:sep].decode("latin-1", errors="replace").strip()
                if not _is_card_text_keyword(keyword):
                    continue
                chunk_limit = _next_budget()
                value = _safe_zlib_decompress(data[sep + 2 :], filename=filename, max_bytes=chunk_limit)
                _record_value(keyword, value, chunk_limit)
        elif ctype == b"iTXt":
            sep1 = data.find(b"\x00")
            if sep1 <= 0 or sep1 + 3 > len(data):
                continue
            keyword = data[:sep1].decode("latin-1", errors="replace").strip()
            if not _is_card_text_keyword(keyword):
                continue
            comp_flag = data[sep1 + 1]
            comp_method = data[sep1 + 2]
            sep2 = data.find(b"\x00", sep1 + 3)
            if sep2 < 0:
                continue
            sep3 = data.find(b"\x00", sep2 + 1)
            if sep3 < 0:
                continue
            if comp_flag == 1 and comp_method != 0:
                continue
            chunk_limit = _next_budget()
            raw_text = data[sep3 + 1 :]
            if comp_flag == 1:
                raw_text = _safe_zlib_decompress(raw_text, filename=filename, max_bytes=chunk_limit)
            _record_value(keyword, raw_text, chunk_limit)

    if not saw_iend:
        raise AppError(
            "character_card_invalid_png",
            {"filename": filename},
            fallback_message=f"Missing PNG IEND chunk in {filename}",
        )
    return chunks


def decode_base64_bytes(raw_bytes: bytes) -> bytes | None:
    """Decode strict or padded base64 bytes, ignoring ASCII whitespace."""
    compact = re.sub(rb"\s+", b"", raw_bytes)
    if not compact:
        return None
    padded = compact + (b"=" * (-len(compact) % 4))
    try:
        return base64.b64decode(padded, validate=True)
    except (binascii.Error, ValueError):
        return None


def decode_card_json_payload(raw_bytes: bytes, *, filename: str = "") -> dict[str, Any]:
    """Decode base64-wrapped or raw UTF-8 JSON character card metadata."""
    decoded = decode_base64_bytes(raw_bytes)
    if decoded is not None:
        try:
            payload = json.loads(decoded.decode("utf-8-sig"))
            if isinstance(payload, dict):
                return payload
        except (UnicodeDecodeError, json.JSONDecodeError):
            pass

    try:
        raw_text = raw_bytes.decode("utf-8-sig").strip()
    except UnicodeDecodeError as exc:
        raise AppError(
            "character_card_invalid_payload",
            {"filename": filename},
            fallback_message=f"Invalid character card encoding in {filename}",
        ) from exc
    if raw_text.startswith("{"):
        try:
            payload = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            raise AppError(
                "character_card_invalid_payload",
                {"filename": filename},
                fallback_message=f"Invalid character card JSON in {filename}",
            ) from exc
        if isinstance(payload, dict):
            return payload

    raise AppError(
        "character_card_invalid_payload",
        {"filename": filename},
        fallback_message=f"Invalid character card payload in {filename}",
    )


def decode_text_file(raw: bytes, *, filename: str) -> str:
    """Decode UTF-16, UTF-8, or GB18030 JSON text."""
    if raw.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError as exc:
            raise AppError(
                "character_card_invalid_payload",
                {"filename": filename},
                fallback_message=f"Cannot decode character card JSON: {filename}",
            ) from exc
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise AppError(
        "character_card_invalid_payload",
        {"filename": filename},
        fallback_message=f"Cannot decode character card JSON: {filename}",
    )


def decode_data_image_uri(uri: str, *, max_bytes: int = MAX_DATA_IMAGE_BYTES) -> tuple[bytes, str] | None:
    """Decode safe raster ``data:image/...;base64,...`` URIs."""
    match = _DATA_IMAGE_URI_RE.match(uri.strip())
    if not match:
        return None
    subtype = match.group(1).strip().lower()
    ext = "jpg" if subtype == "jpeg" else subtype
    if ext not in _SUPPORTED_DATA_IMAGE_SUBTYPES:
        return None
    data = decode_base64_bytes(match.group(2).encode("ascii", errors="ignore"))
    if not data or len(data) > max_bytes:
        return None
    return data, ext


__all__ = [
    "MAX_PNG_TEXT_CHUNKS",
    "MAX_PNG_TEXT_DECOMPRESSED_BYTES",
    "MAX_PNG_TOTAL_TEXT_BYTES",
    "PNG_SIGNATURE",
    "decode_base64_bytes",
    "decode_card_json_payload",
    "decode_data_image_uri",
    "decode_text_file",
    "extract_png_text_chunks",
]
