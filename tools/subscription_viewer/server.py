"""The window's own web server: this computer only, one random port, one secret per start."""

from __future__ import annotations

import json
import mimetypes
import secrets
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from core.agent.subscriptions import SUBSCRIPTION_KINDS, SignIns, query_subscription, sign_out
from tools.subscription_viewer.installer import Installer

POLICY = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)
BODY_LIMIT = 4096


class ViewerServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, page: Path) -> None:
        super().__init__(("127.0.0.1", 0), _Handler)
        self.token = secrets.token_urlsafe(32)
        self.installer = Installer()
        self.sign_ins = SignIns()
        self.files = {
            "/" + file.relative_to(page).as_posix(): file for file in page.rglob("*") if file.is_file()
        }

    @property
    def origin(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"

    @property
    def address(self) -> str:
        return f"{self.origin}/index.html#{self.token}"


class _Handler(BaseHTTPRequestHandler):
    server: ViewerServer

    def log_message(self, *_: object) -> None:
        pass

    def _send(self, status: HTTPStatus, kind: str, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, value: object, status: HTTPStatus = HTTPStatus.OK) -> None:
        self._send(status, "application/json", json.dumps(value, ensure_ascii=False).encode("utf-8"))

    def _from_window(self) -> bool:
        """Another web page can reach this port, but neither with this host name nor with the secret."""
        return f"http://{self.headers.get('Host')}" == self.server.origin

    def do_GET(self) -> None:
        file = self.server.files.get(self.path.split("?")[0]) if self._from_window() else None
        if file is None:
            self._send(HTTPStatus.NOT_FOUND, "text/plain", b"")
            return
        kind = "text/javascript" if file.suffix == ".js" else mimetypes.guess_type(file.name)[0] or "text/plain"
        self._send(HTTPStatus.OK, f"{kind}; charset=utf-8", file.read_bytes())

    def do_POST(self) -> None:
        given = self.headers.get("X-Viewer-Token") or ""
        if not self._from_window() or not secrets.compare_digest(given.encode(), self.server.token.encode()):
            self._json({"error": "invalid"}, HTTPStatus.FORBIDDEN)
            return
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length)) if 0 < length <= BODY_LIMIT else {}
        except ValueError:
            body = {}
        body = body if isinstance(body, dict) else {}
        kind, ticket = str(body.get("kind") or ""), str(body.get("ticket") or "")
        if self.path == "/kinds":
            self._json(list(SUBSCRIPTION_KINDS))
        elif kind not in SUBSCRIPTION_KINDS:
            self._json({"error": "invalid"}, HTTPStatus.BAD_REQUEST)
        elif self.path == "/check":
            found = query_subscription(kind)
            if found.login in ("yes", "api"):
                self.server.sign_ins.finish(kind)
            self._json(found.to_wire())
        elif self.path == "/sign-in":
            self._json({"result": self.server.sign_ins.run(kind)})
        elif self.path == "/sign-out":
            self._json({"result": sign_out(kind)})
        elif self.path == "/prepare":
            self._json(self.server.installer.prepare(kind))
        elif self.path == "/install":
            self._json(self.server.installer.install(kind, ticket))
        else:
            self._json({"error": "invalid"}, HTTPStatus.NOT_FOUND)


__all__ = ["ViewerServer"]
