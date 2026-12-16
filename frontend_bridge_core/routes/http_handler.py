from __future__ import annotations

import hmac
import json
import threading
from contextlib import nullcontext
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from typing import Any, Callable, Iterable, Mapping
from urllib.parse import parse_qs, urlparse

from sdk.agent import AgentRequestError
from sdk.exception import AppError
from sdk.logging import get_logger, log_context, new_log_id

from application.runtime.state import BridgeState
from application.runtime.tasks import (
    _create_task,
    _get_task,
    _run_background_task,
    _update_task,
)
from frontend_bridge_core.routes.http_auth import (
    BRIDGE_AUTH_COOKIE,
    BRIDGE_AUTH_HEADER,
    BRIDGE_AUTH_QUERY,
    BridgeHttpAuthMixin,
)
from frontend_bridge_core.routes.http_responses import (
    is_client_disconnect,
    send_bytes_response,
    send_empty_response,
    send_error_json,
    send_exception_json,
    send_json_response,
    send_stream_response,
    write_cors_headers,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    BytesResponse,
    Router,
    StreamResponse,
    TaskResponse,
)
from frontend_bridge_core.routes.stream_payloads import iter_chunked_body, iter_fixed_body
from frontend_bridge_core.routes.uploads import UploadedFiles, read_uploaded_files

CORS_PREFLIGHT_MAX_AGE_SECONDS = 600
logger = get_logger("frontend_bridge_core.routes.api")

_POLLING_PATHS = {
    "/api/characters/memories/status",
    "/api/health",
    "/api/chat/runtime-status",
    "/api/chat/snapshot",
    "/api/memory/status",
    "/api/model-assets/status",
    "/api/perception/ingest",
    "/api/perception/status",
    "/api/plugins/status",
}


class BridgeHttpHandler(BridgeHttpAuthMixin, BaseHTTPRequestHandler):
    """Shared HTTP transport, authorization, and registered-route dispatch."""

    server_version = "ShinsekaiFrontendBridge/0.1"
    api_router: Router

    @property
    def state(self) -> BridgeState:
        return self.server.state  # type: ignore[attr-defined]

    def handle_one_request(self) -> None:
        with log_context(request_id=new_log_id("req_")):
            super().handle_one_request()

    def log_message(self, fmt: str, *args: Any) -> None:
        method = getattr(self, "command", "")
        path = urlparse(getattr(self, "path", "")).path
        try:
            status = int(args[1])
        except (IndexError, TypeError, ValueError):
            status = 0

        is_polling_request = (
            path in _POLLING_PATHS
            or (
                method in {"GET", "HEAD", "OPTIONS"}
                and path == "/api/characters"
                and parse_qs(urlparse(getattr(self, "path", "")).query).get("view") == ["revision"]
            )
            or (method in {"GET", "HEAD", "OPTIONS"} and path.startswith("/api/agent/"))
            or (
                method in {"GET", "HEAD", "OPTIONS"}
                and path.startswith("/api/tasks/")
                and not path.endswith("/cancel")
            )
            or (
                method == "POST"
                and (
                    (path.startswith("/api/ai/asr/stream/sessions/") and path.endswith("/audio"))
                    or (path.startswith("/api/ai/vision/stream/sessions/") and path.endswith("/frames"))
                )
            )
        )
        if is_polling_request and 0 < status < 400:
            return

        log = (
            logger.error
            if status >= 500
            else logger.warning if status >= 400 else logger.info
        )
        log(
            fmt,
            *args,
            extra={
                "event": "http.request.completed",
                "method": method,
                "path": path,
                "status": status,
            },
        )

    def _log_request_exception(self, exc: Exception) -> None:
        extra = {
            "event": "http.request.failed",
            "method": getattr(self, "command", ""),
            "path": urlparse(getattr(self, "path", "")).path,
            "error_type": exc.__class__.__name__,
        }
        if isinstance(
            exc,
            (
                AppError,
                KeyError,
                FileExistsError,
                FileNotFoundError,
                PermissionError,
                ValueError,
                AgentRequestError,
            ),
        ):
            logger.warning("Frontend bridge request failed: %s", exc, extra=extra)
        else:
            logger.exception("Frontend bridge request failed", extra=extra)

    def _send_cors(self) -> None:
        write_cors_headers(self, compare_digest=hmac.compare_digest)

    @staticmethod
    def _is_client_disconnect(exc: Exception) -> bool:
        return is_client_disconnect(exc)

    def _send_json(self, data: Any, status: HTTPStatus = HTTPStatus.OK) -> None:
        send_json_response(self, data, status)

    def _send_bytes(
        self,
        data: bytes,
        content_type: str,
        status: HTTPStatus = HTTPStatus.OK,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        send_bytes_response(self, data, content_type, status, headers)

    def _send_stream(
        self,
        chunks: Iterable[bytes],
        content_type: str,
        status: HTTPStatus = HTTPStatus.OK,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        send_stream_response(self, chunks, content_type, status, headers)

    def _send_error_json(
        self,
        exc: Exception,
        status: HTTPStatus = HTTPStatus.BAD_REQUEST,
        *,
        error_code: str = "",
        error_params: dict[str, Any] | None = None,
    ) -> None:
        send_error_json(
            self,
            exc,
            status,
            error_code=error_code,
            error_params=error_params,
        )

    def _send_exception_json(self, exc: Exception) -> None:
        send_exception_json(self, exc)

    def _send_empty_response(self, status: HTTPStatus) -> None:
        send_empty_response(self, status)

    def _enqueue_background_task(
        self,
        *,
        kind: str,
        title: str,
        message: str,
        worker: Callable[[str], Any],
        task_updates: dict[str, Any] | None = None,
        cleanup: Callable[[], None] | None = None,
        title_key: str = "",
        title_params: Mapping[str, Any] | None = None,
        message_key: str = "",
        message_params: Mapping[str, Any] | None = None,
    ) -> None:
        try:
            task = _create_task(
                self.state,
                kind=kind,
                title=title,
                message=message,
                title_key=title_key,
                title_params=title_params,
                message_key=message_key,
                message_params=message_params,
            )
            task_id = str(task["id"])
            if task_updates:
                _update_task(self.state, task_id, **task_updates)

            def run_task() -> None:
                try:
                    _run_background_task(
                        self.state,
                        task_id,
                        lambda: worker(task_id),
                    )
                finally:
                    if cleanup is not None:
                        cleanup()

            thread = threading.Thread(target=run_task, daemon=True)
            thread.start()
        except Exception:
            if cleanup is not None:
                cleanup()
            raise
        self._send_json(_get_task(self.state, task_id), HTTPStatus.ACCEPTED)

    def _read_json(self, *, max_body_bytes: int | None = None) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        if max_body_bytes is not None and length > max_body_bytes:
            self.close_connection = True
            raise AppError(
                "http.payload_too_large",
                params={"maxBytes": max_body_bytes},
                fallback_message=f"Request body exceeds maximum allowed size ({max_body_bytes} bytes).",
                http_status=413,
            )
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("request body must be a JSON object")
        return data

    def _try_dispatch_registered_route(
        self,
        method: str,
        path: str,
        query_string: str,
    ) -> bool:
        matched = self.api_router.match(method, path)
        if matched is None:
            return False

        uploads: UploadedFiles | None = None
        try:
            body: dict[str, Any] = {}
            content_type = ""
            raw_body = b""
            body_stream: Any = None

            if matched.route.body_kind is BodyKind.JSON:
                if matched.route.max_body_bytes is not None:
                    body = self._read_json(max_body_bytes=matched.route.max_body_bytes)
                else:
                    body = self._read_json()
            elif matched.route.body_kind is BodyKind.MULTIPART:
                uploads = self._read_upload_files()
            elif matched.route.body_kind is BodyKind.STREAM:
                headers = getattr(self, "headers", None)
                content_type = (
                    str(headers.get("Content-Type") or "").strip()
                    if headers is not None
                    else ""
                )
                transfer_encoding = (
                    str(headers.get("Transfer-Encoding") or "").strip().lower()
                    if headers is not None
                    else ""
                )
                lower_ct = content_type.split(";", 1)[0].strip().lower()
                raw_len = (
                    str(headers.get("Content-Length") or "").strip()
                    if headers is not None
                    else ""
                )
                try:
                    content_length = int(raw_len) if raw_len else 0
                except ValueError as exc:
                    raise AppError(
                        "ai_gateway.invalid_stream_format",
                        fallback_message="Invalid Content-Length header.",
                        http_status=400,
                    ) from exc
                if content_length < 0:
                    raise AppError(
                        "ai_gateway.invalid_stream_format",
                        fallback_message="Content-Length must be non-negative.",
                        http_status=400,
                    )
                if "chunked" in transfer_encoding:
                    self.close_connection = True
                    body_stream = iter_chunked_body(
                        self.rfile,
                        max_chunk_bytes=matched.route.max_body_bytes or (16 * 1024 * 1024),
                    )
                elif lower_ct == "application/json" or (not lower_ct and content_length == 0):
                    if matched.route.max_body_bytes is not None:
                        body = self._read_json(max_body_bytes=matched.route.max_body_bytes)
                    else:
                        body = self._read_json()
                elif lower_ct == "multipart/x-mixed-replace":
                    if content_length <= 0:
                        raise AppError(
                            "ai_gateway.invalid_stream_format",
                            fallback_message="MJPEG upload requires Content-Length or Transfer-Encoding: chunked.",
                            http_status=400,
                        )
                    self.close_connection = True
                    body_stream = iter_fixed_body(self.rfile, content_length)
                else:
                    if (
                        matched.route.max_body_bytes is not None
                        and content_length > matched.route.max_body_bytes
                    ):
                        self.close_connection = True
                        raise AppError(
                            "http.payload_too_large",
                            params={"maxBytes": matched.route.max_body_bytes},
                            fallback_message=(
                                "Request body exceeds maximum allowed size "
                                f"({matched.route.max_body_bytes} bytes)."
                            ),
                            http_status=413,
                        )
                    if content_length > 0:
                        raw_body = self.rfile.read(content_length)
            auth_plugin_id = (
                self._authenticated_plugin_id()
                if hasattr(self, "_authenticated_plugin_id")
                else None
            )
            is_local_desktop = (
                self._is_desktop_local_request()
                if hasattr(self, "_is_desktop_local_request")
                else True
            )
            request = ApiRequest(
                state=self.state,
                method=method,
                path=path,
                query=parse_qs(query_string),
                params=matched.params,
                body=body,
                uploads=uploads,
                auth_plugin_id=auth_plugin_id,
                is_local_desktop=is_local_desktop,
                content_type=content_type,
                raw_body=raw_body,
                body_stream=body_stream,
            )
            response = matched.route.handler(request)
            if isinstance(response, TaskResponse):
                guard = (
                    response.enqueue_guard()
                    if response.enqueue_guard is not None
                    else nullcontext()
                )
                with guard:
                    existing = (
                        response.find_existing()
                        if response.find_existing is not None
                        else None
                    )
                    if existing is not None:
                        self._send_json(existing, HTTPStatus.ACCEPTED)
                    else:
                        cleanup = (
                            uploads.transfer_cleanup() if uploads is not None else None
                        )
                        extra_task_kwargs: dict[str, Any] = {}
                        if response.title_key:
                            extra_task_kwargs["title_key"] = response.title_key
                        if response.title_params:
                            extra_task_kwargs["title_params"] = response.title_params
                        if response.message_key:
                            extra_task_kwargs["message_key"] = response.message_key
                        if response.message_params:
                            extra_task_kwargs["message_params"] = response.message_params
                        self._enqueue_background_task(
                            kind=response.kind,
                            title=response.title,
                            message=response.message,
                            worker=response.worker,
                            task_updates=(
                                dict(response.task_updates)
                                if response.task_updates is not None
                                else None
                            ),
                            cleanup=cleanup,
                            **extra_task_kwargs,
                        )
            elif isinstance(response, BytesResponse):
                self._send_bytes(
                    response.data,
                    response.content_type,
                    response.status,
                    response.headers,
                )
            elif isinstance(response, StreamResponse):
                self._send_stream(
                    response.chunks,
                    response.content_type,
                    response.status,
                    response.headers,
                )
            else:
                self._send_json(response.data, response.status)
        finally:
            if uploads is not None:
                uploads.cleanup()
        return True

    def _read_upload_files(self) -> UploadedFiles:
        return read_uploaded_files(
            self.headers.get("Content-Type", ""),
            self.headers.get("Content-Length", ""),
            self.rfile,
        )

    def do_OPTIONS(self) -> None:  # noqa: N802
        if not self._request_origin_allowed():
            self.send_response(HTTPStatus.FORBIDDEN)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors()
        self.send_header("Access-Control-Max-Age", str(CORS_PREFLIGHT_MAX_AGE_SECONDS))
        self.end_headers()


__all__ = [
    "BRIDGE_AUTH_COOKIE",
    "BRIDGE_AUTH_HEADER",
    "BRIDGE_AUTH_QUERY",
    "BridgeHttpHandler",
    "CORS_PREFLIGHT_MAX_AGE_SECONDS",
]
