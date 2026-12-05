"""Unit tests for bridge HTTP server burst capacity and CORS preflight caching."""

from __future__ import annotations

import ast
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from pathlib import Path
import threading
from types import SimpleNamespace
from urllib.request import Request, urlopen

from frontend_bridge_core.http_server import (
    BRIDGE_REQUEST_QUEUE_SIZE,
    BridgeThreadingHTTPServer,
)
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.http_handler import CORS_PREFLIGHT_MAX_AGE_SECONDS

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_bridge_threading_http_server_configures_backlog_and_daemon_threads() -> None:
    assert BRIDGE_REQUEST_QUEUE_SIZE >= 128
    assert BridgeThreadingHTTPServer.request_queue_size == BRIDGE_REQUEST_QUEUE_SIZE
    assert BridgeThreadingHTTPServer.daemon_threads is True


def test_bridge_servers_use_bridge_threading_http_server() -> None:
    for relative in (
        "frontend_bridge_core/server.py",
        "frontend_bridge_core/mobile_server.py",
    ):
        source = (REPO_ROOT / relative).read_text(encoding="utf-8")
        tree = ast.parse(source, filename=relative)
        called_names: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                if isinstance(node.func, ast.Name):
                    called_names.append(node.func.id)
                elif isinstance(node.func, ast.Attribute):
                    called_names.append(node.func.attr)
        assert "BridgeThreadingHTTPServer" in called_names, relative
        assert "ThreadingHTTPServer" not in called_names, relative


def test_do_options_sets_preflight_max_age_for_allowed_origin() -> None:
    handler = FrontendBridgeHandler.__new__(FrontendBridgeHandler)
    statuses: list[int] = []
    headers: list[tuple[str, str]] = []
    ended = [False]
    handler.headers = {"Origin": "http://shinsekai.localhost", "Host": "127.0.0.1:8787"}
    handler.path = "/api/chat/init"
    handler.server = SimpleNamespace(state=SimpleNamespace(auth_token=""))  # type: ignore[assignment]
    handler.send_response = lambda code, _msg=None: statuses.append(int(code))  # type: ignore[method-assign]
    handler.send_header = lambda key, value: headers.append((key, value))  # type: ignore[method-assign]
    handler.end_headers = lambda: ended.__setitem__(0, True)  # type: ignore[method-assign]

    handler.do_OPTIONS()

    assert statuses == [HTTPStatus.NO_CONTENT]
    assert ended[0] is True
    assert ("Access-Control-Allow-Origin", "http://shinsekai.localhost") in headers
    assert ("Access-Control-Max-Age", str(CORS_PREFLIGHT_MAX_AGE_SECONDS)) in headers
    assert CORS_PREFLIGHT_MAX_AGE_SECONDS == 600


def test_do_options_omits_preflight_max_age_for_disallowed_origin() -> None:
    handler = FrontendBridgeHandler.__new__(FrontendBridgeHandler)
    statuses: list[int] = []
    headers: list[tuple[str, str]] = []
    handler.headers = {"Origin": "http://evil.example", "Host": "127.0.0.1:8787"}
    handler.path = "/api/chat/init"
    handler.server = SimpleNamespace(state=SimpleNamespace(auth_token=""))  # type: ignore[assignment]
    handler.send_response = lambda code, _msg=None: statuses.append(int(code))  # type: ignore[method-assign]
    handler.send_header = lambda key, value: headers.append((key, value))  # type: ignore[method-assign]
    handler.end_headers = lambda: None  # type: ignore[method-assign]

    handler.do_OPTIONS()

    assert statuses == [HTTPStatus.FORBIDDEN]
    assert not any(key == "Access-Control-Max-Age" for key, _value in headers)


def test_bridge_threading_http_server_serves_concurrent_burst_without_refusals() -> None:
    class _BurstHandler(BaseHTTPRequestHandler):
        def log_message(self, _fmt: str, *_args: object) -> None:
            return

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Max-Age", str(CORS_PREFLIGHT_MAX_AGE_SECONDS))
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            body = b'{"ok":true}'
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = BridgeThreadingHTTPServer(("127.0.0.1", 0), _BurstHandler)
    port = int(server.server_address[1])
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        def _send(idx: int) -> int:
            method = "OPTIONS" if idx % 2 == 0 else "GET"
            req = Request(f"http://127.0.0.1:{port}/api/burst/{idx}", method=method)
            with urlopen(req, timeout=5.0) as resp:
                resp.read()
                return int(resp.status)

        with ThreadPoolExecutor(max_workers=40) as pool:
            results = list(pool.map(_send, range(40)))
        assert results == [
            HTTPStatus.NO_CONTENT if idx % 2 == 0 else HTTPStatus.OK
            for idx in range(40)
        ]
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)
