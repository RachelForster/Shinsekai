"""HTTP streaming body decoders, MJPEG multipart parser, and SSE bus serializer."""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping
from contextlib import suppress
import json
import re
from typing import Any

from application.runtime.state import _jsonify
from sdk.exception import AppError

_BOUNDARY_RE = re.compile(
    r'(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))',
    re.IGNORECASE,
)


def query_str(query: Mapping[str, list[str]], key: str, default: str = "") -> str:
    values = query.get(key)
    if not values:
        return default
    return str(values[0] or "").strip() or default


def query_bool(query: Mapping[str, list[str]], key: str, *, default: bool = False) -> bool:
    raw = query_str(query, key, "")
    if not raw:
        return default
    norm = raw.lower()
    if norm in {"1", "true", "yes", "on"}:
        return True
    if norm in {"0", "false", "no", "off"}:
        return False
    raise AppError(
        "ai_gateway.invalid_parameter",
        params={"field": key},
        fallback_message=f"Query parameter {key!r} must be a boolean.",
        http_status=400,
    )


def query_int(
    query: Mapping[str, list[str]],
    key: str,
    *,
    default: int | None = None,
) -> int | None:
    raw = query_str(query, key, "")
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": key},
            fallback_message=f"Query parameter {key!r} must be an integer.",
            http_status=400,
        ) from exc


def query_float(
    query: Mapping[str, list[str]],
    key: str,
    *,
    default: float | None = None,
) -> float | None:
    raw = query_str(query, key, "")
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": key},
            fallback_message=f"Query parameter {key!r} must be a number.",
            http_status=400,
        ) from exc


def iter_chunked_body(
    rfile: Any,
    *,
    max_chunk_bytes: int = 8 * 1024 * 1024,
) -> Iterator[bytes]:
    """Decode HTTP/1.1 Transfer-Encoding: chunked request bodies incrementally."""
    while True:
        size_line = rfile.readline(4096)
        if not size_line:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="Unexpected EOF while reading chunked stream size.",
                http_status=400,
            )
        hex_part = size_line.rstrip(b"\r\n").split(b";", 1)[0].strip()
        try:
            chunk_size = int(hex_part, 16)
        except ValueError as exc:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="Malformed HTTP chunk size header.",
                http_status=400,
            ) from exc
        if chunk_size < 0:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="Invalid negative HTTP chunk size.",
                http_status=400,
            )
        if chunk_size > max_chunk_bytes:
            raise AppError(
                "http.payload_too_large",
                params={"maxBytes": max_chunk_bytes},
                fallback_message=f"Chunk size exceeds maximum allowed size ({max_chunk_bytes} bytes).",
                http_status=413,
            )
        if chunk_size == 0:
            while True:
                trailer = rfile.readline(4096)
                if trailer in (b"\r\n", b"\n", b""):
                    break
            return

        parts: list[bytes] = []
        remaining = chunk_size
        while remaining > 0:
            block = rfile.read(remaining)
            if not block:
                raise AppError(
                    "ai_gateway.invalid_stream_format",
                    fallback_message="Unexpected EOF inside HTTP chunk payload.",
                    http_status=400,
                )
            parts.append(block)
            remaining -= len(block)

        crlf = rfile.readline(16)
        if crlf not in (b"\r\n", b"\n"):
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="Malformed CRLF terminator after HTTP chunk payload.",
                http_status=400,
            )
        yield b"".join(parts)


def iter_fixed_body(
    rfile: Any,
    length: int,
    *,
    read_size: int = 65536,
) -> Iterator[bytes]:
    """Stream a fixed Content-Length request body without loading it all into RAM."""
    remaining = max(0, int(length))
    while remaining > 0:
        block = rfile.read(min(read_size, remaining))
        if not block:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="Unexpected EOF while reading streaming request body.",
                http_status=400,
            )
        remaining -= len(block)
        yield block


def extract_multipart_boundary(content_type: str) -> bytes:
    """Extract raw multipart boundary token from a Content-Type header."""
    match = _BOUNDARY_RE.search(str(content_type or ""))
    if match is None:
        raise AppError(
            "ai_gateway.invalid_stream_format",
            fallback_message="Missing multipart boundary parameter in Content-Type.",
            http_status=400,
        )
    token = (match.group(1) or match.group(2) or "").strip()
    if not token:
        raise AppError(
            "ai_gateway.invalid_stream_format",
            fallback_message="Empty multipart boundary parameter in Content-Type.",
            http_status=400,
        )
    return token.encode("latin-1", errors="ignore")


def _parse_part_headers(header_blob: bytes) -> tuple[str, int | None]:
    mime_type = ""
    content_length: int | None = None
    for line in header_blob.decode("latin-1", errors="replace").splitlines():
        name, sep, value = line.partition(":")
        if not sep:
            continue
        lower_name = name.strip().lower()
        clean_val = value.strip()
        if lower_name == "content-type":
            mime_type = clean_val.split(";", 1)[0].strip().lower()
        elif lower_name == "content-length":
            try:
                content_length = max(0, int(clean_val))
            except ValueError as exc:
                raise AppError(
                    "ai_gateway.invalid_stream_format",
                    fallback_message="Invalid Content-Length header in multipart stream part.",
                    http_status=400,
                ) from exc
    return mime_type, content_length


def iter_mjpeg_frames(
    chunks: Iterable[bytes],
    *,
    boundary: bytes,
    max_frame_bytes: int,
) -> Iterator[tuple[bytes, str]]:
    """Incrementally yield (image_bytes, mime_type) pairs from a multipart MJPEG stream."""
    delimiter = b"--" + boundary
    chunk_iter = iter(chunks)
    buf = bytearray()
    eof = False
    state = "seek_boundary"
    part_mime = ""
    part_length: int | None = None

    def _fill() -> bool:
        nonlocal eof
        if eof:
            return False
        try:
            nxt = next(chunk_iter)
        except StopIteration:
            eof = True
            return False
        if nxt:
            buf.extend(nxt)
            if len(buf) > max_frame_bytes + 65536:
                raise AppError(
                    "ai_gateway.payload_too_large",
                    params={"maxBytes": max_frame_bytes},
                    fallback_message=f"Multipart stream frame exceeds maximum allowed size ({max_frame_bytes} bytes).",
                    http_status=413,
                )
        return True

    while True:
        if state == "seek_boundary":
            idx = buf.find(delimiter)
            if idx < 0:
                if eof:
                    return
                if len(buf) > max_frame_bytes + 65536:
                    raise AppError(
                        "ai_gateway.invalid_stream_format",
                        fallback_message="Multipart boundary not found within allowed buffer limit.",
                        http_status=400,
                    )
                _fill()
                continue
            after = idx + len(delimiter)
            while len(buf) < after + 2 and _fill():
                pass
            if bytes(buf[after : after + 2]) == b"--":
                return
            del buf[:after]
            if buf.startswith(b"\r\n"):
                del buf[:2]
            elif buf.startswith(b"\n"):
                del buf[:1]
            state = "read_headers"
            continue

        if state == "read_headers":
            sep_idx = buf.find(b"\r\n\r\n")
            sep_len = 4
            if sep_idx < 0:
                sep_idx = buf.find(b"\n\n")
                sep_len = 2
            if sep_idx < 0:
                if eof:
                    return
                if len(buf) > 16384:
                    raise AppError(
                        "ai_gateway.invalid_stream_format",
                        fallback_message="Multipart part header section too large.",
                        http_status=400,
                    )
                _fill()
                continue
            header_blob = bytes(buf[:sep_idx])
            del buf[: sep_idx + sep_len]
            part_mime, part_length = _parse_part_headers(header_blob)
            if part_length is not None and part_length > max_frame_bytes:
                raise AppError(
                    "ai_gateway.payload_too_large",
                    params={"maxBytes": max_frame_bytes},
                    fallback_message=f"Video frame exceeds maximum allowed size ({max_frame_bytes} bytes).",
                    http_status=413,
                )
            state = "read_body"
            continue

        if part_length is not None:
            while len(buf) < part_length:
                if not _fill():
                    raise AppError(
                        "ai_gateway.invalid_stream_format",
                        fallback_message="Unexpected EOF while reading fixed-length multipart frame.",
                        http_status=400,
                    )
            frame = bytes(buf[:part_length])
            del buf[:part_length]
            state = "seek_boundary"
            if frame:
                yield frame, part_mime
            continue

        next_delim = buf.find(delimiter)
        if next_delim < 0:
            if eof:
                return
            _fill()
            continue
        frame_end = next_delim
        if frame_end >= 2 and bytes(buf[frame_end - 2 : frame_end]) == b"\r\n":
            frame_end -= 2
        elif frame_end >= 1 and bytes(buf[frame_end - 1 : frame_end]) == b"\n":
            frame_end -= 1
        frame = bytes(buf[:frame_end])
        del buf[:next_delim]
        state = "seek_boundary"
        if frame:
            yield frame, part_mime


def format_sse_event(
    event: str,
    payload: Mapping[str, Any],
    *,
    event_id: int | None = None,
) -> bytes:
    """Serialize an SSE frame with optional id and UTF-8 JSON payload."""
    lines: list[str] = []
    if event_id is not None:
        lines.append(f"id: {int(event_id)}")
    lines.append(f"event: {event}")
    encoded = json.dumps(_jsonify(dict(payload)), ensure_ascii=False)
    lines.append(f"data: {encoded}")
    return ("\n".join(lines) + "\n\n").encode("utf-8")


def iter_bus_sse(
    bus: Any,
    *,
    ready_payload: Mapping[str, Any],
    after_seq: int = 0,
    heartbeat_sec: float = 15.0,
) -> Iterator[bytes]:
    """Stream StreamEventBus updates over SSE with periodic keepalive comments."""
    yield format_sse_event("session.ready", ready_payload, event_id=0)
    subscription = bus.subscribe(after_seq=after_seq, heartbeat_sec=heartbeat_sec)
    try:
        for item in subscription:
            if item is None:
                yield b": keepalive\n\n"
                continue
            yield format_sse_event(item.event, item.data, event_id=item.seq)
            if item.event == "session.closed":
                return
    finally:
        close_fn = getattr(subscription, "close", None)
        if callable(close_fn):
            with suppress(Exception):
                close_fn()


__all__ = [
    "extract_multipart_boundary",
    "format_sse_event",
    "iter_bus_sse",
    "iter_chunked_body",
    "iter_fixed_body",
    "iter_mjpeg_frames",
    "query_bool",
    "query_float",
    "query_int",
    "query_str",
]
