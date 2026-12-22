"""HTTP response serialization, CORS, binary, and SSE helpers for BridgeHttpHandler."""

from __future__ import annotations

import hmac
from collections.abc import Callable, Iterable, Mapping
from http import HTTPStatus
import json
from typing import Any
from urllib.parse import parse_qs, urlparse

from application.chat.templates import NoValidCharactersError
from application.runtime.state import _jsonify
from frontend_bridge_core.plugin_auth import resolve_issued_plugin_cookie_header
from frontend_bridge_core.routes.http_auth import (
    BRIDGE_AUTH_COOKIE,
    BRIDGE_AUTH_HEADER,
    BRIDGE_AUTH_QUERY,
)
from frontend_bridge_core.security import safe_header_value
from sdk.agent import AgentRequestError
from sdk.exception import AppError

_AGENT_ERROR_HTTP_STATUS = {
    "BACKEND_UNAVAILABLE": HTTPStatus.SERVICE_UNAVAILABLE,
    "WORKER_LOST": HTTPStatus.SERVICE_UNAVAILABLE,
    "AUTH_REQUIRED": HTTPStatus.FORBIDDEN,
    "TOOL_DENIED": HTTPStatus.FORBIDDEN,
    "SESSION_BUSY": HTTPStatus.CONFLICT,
    "SESSION_BACKEND_MISMATCH": HTTPStatus.CONFLICT,
    "SESSION_RESUME_UNAVAILABLE": HTTPStatus.CONFLICT,
    "IDEMPOTENCY_CONFLICT": HTTPStatus.CONFLICT,
    "LIMIT_EXCEEDED": HTTPStatus.TOO_MANY_REQUESTS,
    "CONFIRMATION_REQUIRED": HTTPStatus.FORBIDDEN,
    "INPUT_STALE": HTTPStatus.CONFLICT,
}

_CLIENT_DISCONNECT_ERRORS = (
    BrokenPipeError,
    ConnectionResetError,
    ConnectionAbortedError,
)


def is_client_disconnect(exc: Exception) -> bool:
    """Return True when the socket error reflects client disconnect rather than a server bug."""
    return isinstance(exc, _CLIENT_DISCONNECT_ERRORS)


def write_cors_headers(
    handler: Any,
    *,
    compare_digest: Callable[[str, str], bool] = hmac.compare_digest,
) -> None:
    """Write CORS headers and token-derived cookies for the current request."""
    origin = handler._allowed_origin_header(str(handler.headers.get("Origin") or ""))
    if origin:
        handler.send_header("Access-Control-Allow-Origin", origin)
        handler.send_header("Vary", "Origin")
    handler.send_header(
        "Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, DELETE, OPTIONS"
    )
    handler.send_header(
        "Access-Control-Allow-Headers",
        f"Authorization, Content-Type, Range, X-Task-Id, {BRIDGE_AUTH_HEADER}",
    )
    handler.send_header(
        "Access-Control-Expose-Headers",
        "Accept-Ranges, Content-Length, Content-Range, X-Audio-Duration, X-Ai-Provider, X-Ai-Model",
    )
    parsed = urlparse(getattr(handler, "path", ""))
    query = parse_qs(parsed.query)
    query_token = str(
        (query.get(BRIDGE_AUTH_QUERY) or query.get("token") or [""])[0]
    ).strip()
    required = (
        str(getattr(handler.state, "auth_token", "") or "").strip()
        if query_token
        else ""
    )
    if required and compare_digest(query_token, required):
        handler.send_header(
            "Set-Cookie",
            f"{BRIDGE_AUTH_COOKIE}={safe_header_value(required)}; "
            "Path=/; HttpOnly; SameSite=Strict",
        )
    elif required and query_token:
        cookie_header = resolve_issued_plugin_cookie_header(
            required, parsed.path, query_token
        )
        if cookie_header:
            handler.send_header("Set-Cookie", cookie_header)


def _send_extra_headers(handler: Any, headers: Mapping[str, str] | None) -> None:
    if not headers:
        return
    for key, value in headers.items():
        clean_key = safe_header_value(str(key))
        if clean_key:
            handler.send_header(clean_key, safe_header_value(str(value)))


def send_json_response(
    handler: Any,
    data: Any,
    status: HTTPStatus = HTTPStatus.OK,
) -> None:
    raw = json.dumps(_jsonify(data), ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler._send_cors()
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(raw)))
    try:
        handler.end_headers()
        handler.wfile.write(raw)
    except _CLIENT_DISCONNECT_ERRORS:
        return


def send_bytes_response(
    handler: Any,
    data: bytes,
    content_type: str,
    status: HTTPStatus = HTTPStatus.OK,
    headers: Mapping[str, str] | None = None,
) -> None:
    handler.send_response(status)
    handler._send_cors()
    handler.send_header("Content-Type", safe_header_value(content_type))
    handler.send_header("Content-Length", str(len(data)))
    _send_extra_headers(handler, headers)
    try:
        handler.end_headers()
        handler.wfile.write(data)
    except _CLIENT_DISCONNECT_ERRORS:
        return


def send_stream_response(
    handler: Any,
    chunks: Iterable[bytes],
    content_type: str,
    status: HTTPStatus = HTTPStatus.OK,
    headers: Mapping[str, str] | None = None,
) -> None:
    handler.close_connection = True
    handler.send_response(status)
    handler._send_cors()
    handler.send_header("Content-Type", safe_header_value(content_type))
    handler.send_header("Cache-Control", "no-cache")
    handler.send_header("X-Accel-Buffering", "no")
    handler.send_header("Connection", "close")
    _send_extra_headers(handler, headers)
    try:
        handler.end_headers()
        for chunk in chunks:
            if not chunk:
                continue
            handler.wfile.write(chunk)
            handler.wfile.flush()
    except _CLIENT_DISCONNECT_ERRORS:
        return
    finally:
        close_fn = getattr(chunks, "close", None)
        if callable(close_fn):
            try:
                close_fn()
            except Exception:
                pass


def send_error_json(
    handler: Any,
    exc: Exception,
    status: HTTPStatus = HTTPStatus.BAD_REQUEST,
    *,
    error_code: str = "",
    error_params: dict[str, Any] | None = None,
) -> None:
    payload: dict[str, Any] = {"error": str(exc), "type": exc.__class__.__name__}
    resolved_code = error_code or str(getattr(exc, "error_code", "") or "")
    if resolved_code:
        payload["errorCode"] = resolved_code
    resolved_params = (
        error_params
        if error_params is not None
        else getattr(exc, "error_params", None)
    )
    if isinstance(resolved_params, dict) and resolved_params:
        payload["errorParams"] = dict(resolved_params)
    handler._send_json(payload, status)


def send_exception_json(handler: Any, exc: Exception) -> None:
    if isinstance(exc, AgentRequestError):
        code = exc.error.code
        status = _AGENT_ERROR_HTTP_STATUS.get(code, HTTPStatus.BAD_REQUEST)
        handler._send_json(
            {
                "error": exc.error.message,
                "errorCode": code,
                "agentError": exc.error.to_wire(),
            },
            status,
        )
    elif isinstance(exc, AppError):
        try:
            app_status = HTTPStatus(exc.http_status)
        except ValueError:
            app_status = HTTPStatus.BAD_REQUEST
        handler._send_error_json(
            exc,
            app_status,
            error_code=exc.error_code,
            error_params=exc.error_params,
        )
    elif isinstance(exc, NoValidCharactersError):
        handler._send_error_json(
            exc,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            error_code=exc.error_code,
        )
    elif isinstance(exc, FileExistsError):
        handler._send_error_json(exc, HTTPStatus.CONFLICT)
    elif isinstance(exc, (KeyError, FileNotFoundError)):
        handler._send_error_json(exc, HTTPStatus.NOT_FOUND)
    elif isinstance(exc, PermissionError):
        handler._send_error_json(exc, HTTPStatus.FORBIDDEN)
    else:
        handler._send_error_json(exc)


def send_empty_response(handler: Any, status: HTTPStatus) -> None:
    handler.send_response(status)
    handler._send_cors()
    handler.send_header("Content-Length", "0")
    try:
        handler.end_headers()
    except _CLIENT_DISCONNECT_ERRORS:
        return
