"""Signing in: one window per agent, waited for, and closed when no longer needed. Signing out: its own command."""

from __future__ import annotations

import importlib
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from core.agent.subscriptions import SUBSCRIPTION_KINDS, dsh, sign_in, sign_out as sign_out_function

signing_out = importlib.import_module("core.agent.subscriptions.sign_out")


@pytest.fixture
def program(monkeypatch: pytest.MonkeyPatch):
    """Let Codex's sign-in run some Python instead, without a visible window."""
    if sys.platform != "win32":
        pytest.skip("opens a Windows console")
    monkeypatch.setattr(sign_in.subprocess, "CREATE_NEW_CONSOLE", sign_in.subprocess.CREATE_NO_WINDOW)
    monkeypatch.setattr(sign_in, "find_external_agent", lambda kind: Path(sys.executable))
    return lambda code: monkeypatch.setitem(sign_in.SIGN_IN_COMMANDS, "codex", ("-I", "-c", code))


def test_every_agent_has_a_way_in_and_out() -> None:
    assert set(sign_in.SIGN_IN_COMMANDS) == set(SUBSCRIPTION_KINDS)
    assert {*signing_out.SIGN_OUT_COMMANDS, "dsh"} == set(SUBSCRIPTION_KINDS)


def test_waits_for_the_window_to_close(program, tmp_path: Path) -> None:
    mark = tmp_path / "signed in"
    program(f"import os, pathlib; pathlib.Path({str(mark)!r}).write_text(str(os.listdir()))")
    assert sign_in.SignIns().run("codex") == "done"
    assert mark.read_text() == "[]", "it starts in an empty folder"


def test_one_window_per_agent_that_can_be_closed(program) -> None:
    program("import time; time.sleep(60)")
    windows, results = sign_in.SignIns(), []
    waiting = threading.Thread(target=lambda: results.append(windows.run("codex")))
    waiting.start()
    deadline = time.monotonic() + 10
    while not windows._open.get("codex") and time.monotonic() < deadline:
        time.sleep(0.02)
    assert windows.run("codex") == "busy"
    windows.finish("claude")
    assert waiting.is_alive()
    windows.finish("codex")
    waiting.join(10)
    assert results == ["done"]
    assert windows._open == {}


def test_a_forgotten_window_is_closed(program, monkeypatch: pytest.MonkeyPatch) -> None:
    program("import time; time.sleep(60)")
    monkeypatch.setattr(sign_in, "SIGN_IN_SECONDS", 0.3)
    assert sign_in.SignIns().run("codex") == "timeout"


def test_says_why_it_cannot_start(program, monkeypatch: pytest.MonkeyPatch) -> None:
    windows = sign_in.SignIns()
    assert windows.run("calc.exe") == "missing"
    monkeypatch.setattr(sign_in, "find_external_agent", lambda kind: Path("C:/missing/codex.exe"))
    assert windows.run("codex") == "failed"
    monkeypatch.setattr(sign_in, "find_external_agent", lambda kind: None)
    assert windows.run("codex") == "missing"
    assert windows._open == {}


def test_signs_out_with_the_agents_own_command(monkeypatch: pytest.MonkeyPatch) -> None:
    ran: list[list[str]] = []
    code = 0

    def run(command: list, *_: object, **__: object) -> tuple[int, str, str]:
        ran.append([str(part) for part in command])
        return code, "", ""

    monkeypatch.setattr(signing_out, "run", run)
    monkeypatch.setattr(signing_out, "find_external_agent", lambda kind: Path(kind))
    assert sign_out_function("claude") == "done"
    assert sign_out_function("antigravity") == "done"
    assert ran == [["claude", "auth", "logout"], ["antigravity", "logout"]]
    code = 1
    assert sign_out_function("codex") == "failed"
    assert sign_out_function("calc.exe") == "missing"
    monkeypatch.setattr(signing_out, "find_external_agent", lambda kind: None)
    assert sign_out_function("codex") == "missing"


@pytest.mark.parametrize(("status", "result"), [("signed-out", "done"), ("credential-stored", "failed"), ("unknown", "failed")])
def test_dsh_is_signed_out_only_when_it_says_so(status: str, result: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(signing_out, "find_external_agent", lambda kind: Path("dsh"))
    monkeypatch.setattr(dsh, "run", lambda *_, **__: (0, f'noise\n{{"dshAccount": {{"status": "{status}"}}}}\n', ""))
    assert sign_out_function("dsh") == result


def test_a_program_that_does_not_answer_is_a_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    def run(*_: object) -> None:
        raise subprocess.TimeoutExpired("codex", 30)

    monkeypatch.setattr(signing_out, "run", run)
    monkeypatch.setattr(signing_out, "find_external_agent", lambda kind: Path("codex"))
    assert sign_out_function("codex") == "failed"
