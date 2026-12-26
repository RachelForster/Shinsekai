"""Request payload decoding and OpenAI SSE formatting for AI gateway routes."""

from __future__ import annotations

import base64
import binascii
from collections.abc import Iterator
import json
from typing import Any

from frontend_bridge_core.routes.router import ApiRequest
from sdk.exception import AppError

EXT_BY_AUDIO_MIME = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/ogg": ".ogg",
    "audio/opus": ".opus",
    "audio/flac": ".flac",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/webm": ".webm",
}


def require_config_manager(request: ApiRequest) -> Any:
    config = getattr(request.state, "config_manager", None)
    if config is None:
        raise AppError(
            "ai_gateway.config_unavailable",
            fallback_message="Host configuration is not initialized.",
            http_status=503,
        )
    return config


def resolve_project_root(request: ApiRequest) -> str | None:
    raw = getattr(request.state, "project_root_dir", None) or getattr(
        request.state, "project_root", None
    )
    text = str(raw or "").strip()
    return text or None


def decode_base64_payload(
    raw: Any,
    *,
    field_name: str,
    max_bytes: int,
    allow_remote_rejection: bool = False,
) -> tuple[bytes, str]:
    text = str(raw or "").strip()
    if not text:
        raise AppError(
            "ai_gateway.missing_payload",
            params={"field": field_name},
            fallback_message=f"{field_name} is required.",
            http_status=400,
        )
    mime_type = ""
    b64_part = text
    if text.lower().startswith(("http://", "https://")) and allow_remote_rejection:
        raise AppError(
            "ai_gateway.invalid_base64",
            params={"field": field_name},
            fallback_message=f"Remote URLs are not accepted for {field_name}; provide base64 or a data URI.",
            http_status=400,
        )
    if text.lower().startswith("data:"):
        header, comma, payload = text.partition(",")
        if not comma:
            raise AppError(
                "ai_gateway.invalid_base64",
                params={"field": field_name},
                fallback_message=f"Malformed data URI in {field_name}.",
                http_status=400,
            )
        meta = header[5:]
        if ";base64" not in meta.lower():
            raise AppError(
                "ai_gateway.invalid_base64",
                params={"field": field_name},
                fallback_message=f"Data URI in {field_name} must use base64 encoding.",
                http_status=400,
            )
        mime_type = meta.split(";", 1)[0].strip().lower()
        b64_part = payload.strip()

    max_encoded_chars = ((max_bytes + 2) // 3) * 4 + 64
    compact = "".join(b64_part.split())
    if len(compact) > max_encoded_chars:
        raise AppError(
            "ai_gateway.payload_too_large",
            params={"field": field_name, "maxBytes": max_bytes},
            fallback_message=f"{field_name} exceeds maximum allowed payload size.",
            http_status=413,
        )

    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AppError(
            "ai_gateway.invalid_base64",
            params={"field": field_name},
            fallback_message=f"Invalid base64 encoding in {field_name}.",
            http_status=400,
        ) from exc

    if not decoded:
        raise AppError(
            "ai_gateway.invalid_base64",
            params={"field": field_name},
            fallback_message=f"{field_name} decoded to empty bytes.",
            http_status=400,
        )
    if len(decoded) > max_bytes:
        raise AppError(
            "ai_gateway.payload_too_large",
            params={"field": field_name, "maxBytes": max_bytes},
            fallback_message=f"{field_name} exceeds maximum allowed size of {max_bytes} bytes.",
            http_status=413,
        )
    return decoded, mime_type


def optional_float(value: Any, *, field_name: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": field_name},
            fallback_message=f"{field_name} must be a number.",
            http_status=400,
        )
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": field_name},
            fallback_message=f"{field_name} must be a number.",
            http_status=400,
        ) from exc


def optional_int(value: Any, *, field_name: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": field_name},
            fallback_message=f"{field_name} must be an integer.",
            http_status=400,
        )
    return value


def validate_response_format(raw: Any) -> str:
    value = str(raw or "bytes").strip().lower() or "bytes"
    if value not in {"bytes", "base64"}:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "responseFormat"},
            fallback_message="responseFormat must be 'bytes' or 'base64'.",
            http_status=400,
        )
    return value


def iter_openai_sse_chunks(
    *,
    completion_id: str,
    created: int,
    provider: str,
    model: str,
    deltas: Iterator[Any],
) -> Iterator[bytes]:
    """Encode gateway LLM deltas into OpenAI-compatible Server-Sent Events."""
    sent_role = False
    try:
        for delta in deltas:
            delta_obj: dict[str, Any] = {}
            if not sent_role:
                delta_obj["role"] = "assistant"
                sent_role = True
            if delta.content:
                delta_obj["content"] = delta.content
            if delta.reasoning:
                delta_obj["reasoning_content"] = delta.reasoning
            chunk_payload = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": model,
                "provider": provider,
                "choices": [{"index": 0, "delta": delta_obj, "finish_reason": None}],
            }
            yield f"data: {json.dumps(chunk_payload, ensure_ascii=False)}\n\n".encode("utf-8")

        if not sent_role:
            initial_payload = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": model,
                "provider": provider,
                "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}, "finish_reason": None}],
            }
            yield f"data: {json.dumps(initial_payload, ensure_ascii=False)}\n\n".encode("utf-8")

        stop_payload = {
            "id": completion_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": model,
            "provider": provider,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        }
        yield f"data: {json.dumps(stop_payload, ensure_ascii=False)}\n\n".encode("utf-8")
    except Exception as exc:
        err_payload: dict[str, Any] = {
            "error": {"message": str(exc), "type": exc.__class__.__name__}
        }
        if isinstance(exc, AppError) and exc.error_code:
            err_payload["errorCode"] = exc.error_code
        yield f"data: {json.dumps(err_payload, ensure_ascii=False)}\n\n".encode("utf-8")
    finally:
        close_fn = getattr(deltas, "close", None)
        if callable(close_fn):
            try:
                close_fn()
            except Exception:
                pass
    yield b"data: [DONE]\n\n"
