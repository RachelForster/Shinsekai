"""The stand-alone window: who may talk to its server, and that it installs only what was shown."""

from __future__ import annotations

import hashlib
import http.client
import json
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

from core.agent.subscriptions.model import Subscription
from tools.subscription_viewer import installer, server


@pytest.fixture
def viewer(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[server.ViewerServer]:
    (tmp_path / "index.html").write_text("<p>page</p>", encoding="utf-8")
    (tmp_path.parent / "outside.txt").write_text("private", encoding="utf-8")
    monkeypatch.setattr(server, "query_subscription", lambda kind: Subscription(kind, plan="Pro"))
    running = server.ViewerServer(tmp_path)
    threading.Thread(target=running.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
    yield running
    running.shutdown()
    running.server_close()


def ask(viewer: server.ViewerServer, method: str, path: str, body: object = None, **headers: str) -> tuple[int, bytes]:
    connection = http.client.HTTPConnection("127.0.0.1", viewer.server_address[1], timeout=10)
    connection.request(method, path, json.dumps(body) if body is not None else None, headers)
    reply = connection.getresponse()
    content = reply.read()
    connection.close()
    return reply.status, content


def test_the_page_is_served_and_nothing_else(viewer: server.ViewerServer) -> None:
    assert ask(viewer, "GET", "/index.html") == (200, b"<p>page</p>")
    for path in ("/", "/../outside.txt", "/%2e%2e/outside.txt", "/missing.js"):
        assert ask(viewer, "GET", path) == (404, b"")


def test_only_the_window_itself_may_ask(viewer: server.ViewerServer) -> None:
    secret = {"X-Viewer-Token": viewer.token}
    assert ask(viewer, "POST", "/kinds", {}, **secret)[0] == 200
    assert ask(viewer, "POST", "/kinds", {})[0] == 403
    assert ask(viewer, "POST", "/kinds", {}, **{"X-Viewer-Token": "é"})[0] == 403
    # A page that made its own host name point to this computer.
    elsewhere = {"Host": f"example.test:{viewer.server_address[1]}"}
    assert ask(viewer, "POST", "/kinds", {}, **secret, **elsewhere)[0] == 403
    assert ask(viewer, "GET", "/index.html", **elsewhere)[0] == 404


def test_check_answers_for_known_programs_only(viewer: server.ViewerServer) -> None:
    secret = {"X-Viewer-Token": viewer.token}
    status, body = ask(viewer, "POST", "/check", {"kind": "codex"}, **secret)
    assert (status, json.loads(body)["plan"]) == (200, "Pro")
    assert ask(viewer, "POST", "/check", {"kind": "calc.exe"}, **secret)[0] == 400
    assert ask(viewer, "POST", "/check", "text", **secret)[0] == 400


def test_a_signed_in_program_needs_no_sign_in_window(viewer: server.ViewerServer, monkeypatch: pytest.MonkeyPatch) -> None:
    secret, closed = {"X-Viewer-Token": viewer.token}, []
    monkeypatch.setattr(viewer.sign_ins, "run", lambda kind: f"ran {kind}")
    monkeypatch.setattr(viewer.sign_ins, "finish", closed.append)
    assert json.loads(ask(viewer, "POST", "/sign-in", {"kind": "codex"}, **secret)[1]) == {"result": "ran codex"}
    assert ask(viewer, "POST", "/sign-in", {"kind": "calc.exe"}, **secret)[0] == 400
    monkeypatch.setattr(server, "sign_out", lambda kind: f"left {kind}")
    assert json.loads(ask(viewer, "POST", "/sign-out", {"kind": "codex"}, **secret)[1]) == {"result": "left codex"}
    for login in ("no", "unknown", "yes"):
        monkeypatch.setattr(server, "query_subscription", lambda kind, login=login: Subscription(kind, login=login))
        ask(viewer, "POST", "/check", {"kind": "codex"}, **secret)
    assert closed == ["codex"]


@pytest.fixture
def ran(monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
    """Every command an install would have run; the program appears once one did."""
    commands: list[list[str]] = []
    monkeypatch.setattr(installer, "find_external_agent", lambda kind: Path("program") if commands else None)
    monkeypatch.setattr(installer, "find_program", lambda name: name)
    monkeypatch.setattr(installer, "_download", lambda url: b'{"version": "1.2.3"}')
    monkeypatch.setattr(installer, "_run", lambda command, folder: (commands.append(command), (0, ""))[1])
    return commands


def test_installs_the_shown_version_once(ran: list[list[str]]) -> None:
    one = installer.Installer()
    plan = one.prepare("claude")
    assert (plan["package"], plan["version"]) == ("@anthropic-ai/claude-code", "1.2.3")
    assert one.install("claude", plan["ticket"]) == {}
    assert ran[0][-2:] == ["--allow-scripts=@anthropic-ai/claude-code", "@anthropic-ai/claude-code@1.2.3"]
    assert one.install("claude", plan["ticket"]) == {"error": "expired"}
    assert len(ran) == 1


def test_a_ticket_fits_only_its_own_program(ran: list[list[str]], monkeypatch: pytest.MonkeyPatch) -> None:
    one = installer.Installer()
    ticket = one.prepare("claude")["ticket"]
    assert one.install("codex", ticket) == {"error": "expired"}
    ticket = one.prepare("claude")["ticket"]
    now = installer.time.monotonic()
    monkeypatch.setattr(installer.time, "monotonic", lambda: now + installer.TICKET_SECONDS + 1)
    assert one.install("claude", ticket) == {"error": "expired"}
    assert ran == []


def test_runs_the_very_script_whose_checksum_was_shown(monkeypatch: pytest.MonkeyPatch) -> None:
    script, seen = b"Write-Output 'hello'", []

    def run(command: list[str], folder: str) -> tuple[int, str]:
        seen.append((Path(folder) / "install.txt").read_bytes())
        return 1, "npm error code ENOSPC"

    monkeypatch.setattr(installer, "find_external_agent", lambda kind: None)
    monkeypatch.setattr(installer, "_download", lambda url: script)
    monkeypatch.setattr(installer, "_run", run)
    one = installer.Installer()
    plan = one.prepare("cursor")
    assert plan["sha256"] == hashlib.sha256(script).hexdigest()
    monkeypatch.setattr(installer, "_download", lambda url: pytest.fail("must not load it again"))
    assert one.install("cursor", plan["ticket"]) == {"error": "ENOSPC"}
    assert seen == [script]


def test_says_why_nothing_can_be_installed(ran: list[list[str]], monkeypatch: pytest.MonkeyPatch) -> None:
    one = installer.Installer()
    monkeypatch.setattr(installer, "find_program", lambda name: None)
    assert one.prepare("codex") == {"error": "node"}

    def offline(url: str) -> bytes:
        raise OSError

    monkeypatch.setattr(installer, "_download", offline)
    assert one.prepare("cursor") == {"error": "offline"}
    monkeypatch.setattr(installer, "find_external_agent", lambda kind: Path("program"))
    assert one.prepare("cursor") == {"error": "exists"}
    assert ran == []


def test_a_redirect_must_stay_on_the_makers_site() -> None:
    follow = installer._SameSite()
    request = installer.urllib.request.Request("https://cursor.com/install")
    for url in ("https://example.test/install", "http://cursor.com/install"):
        assert follow.redirect_request(request, None, 302, "Found", {}, url) is None
    assert follow.redirect_request(request, None, 302, "Found", {}, "https://cursor.com/new") is not None
