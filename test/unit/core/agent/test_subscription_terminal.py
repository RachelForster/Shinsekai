"""The hidden terminal, with a real program in it."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

from core.agent.subscriptions.terminal import COLUMNS, Terminal, _screen_text

PROGRAM = """
import sys
print("\\x1b[31mready\\x1b[0m", sys.stdin.isatty(), flush=True)
print("got <" + input() + ">", flush=True)
input()
"""


def test_cursor_forward_preserves_word_boundaries_on_windows() -> None:
    assert _screen_text(b"\x1b[31mready\x1b[m\x1b[1CTrue\r\n") == "ready True\r\n"
    assert _screen_text(b"Plan,\x1b[Csearch\x1b[3Cnow") == "Plan, search   now"
    assert _screen_text(b"\x1b[9999C") == " " * COLUMNS
    assert _screen_text(b"\x1b]0;title\x1b\\\x1b[H\x1b[?25h") == ""


def test_types_into_a_program_and_reads_its_screen(tmp_path: Path) -> None:
    command = [sys.executable, "-I", "-c", PROGRAM]
    with Terminal(command, folder=tmp_path, environment=dict(os.environ)) as terminal:
        assert terminal.wait_for("ready True", 20)
        terminal.type("hello\r")
        assert terminal.wait_for("got <hello>", 10)
        assert "\x1b[31m" not in terminal.text()


def test_stops_waiting_when_the_text_does_not_come(tmp_path: Path) -> None:
    command = [sys.executable, "-I", "-c", PROGRAM]
    with Terminal(command, folder=tmp_path, environment=dict(os.environ)) as terminal:
        assert not terminal.wait_for("never printed", 0.5)


def test_a_missing_program_is_an_os_error(tmp_path: Path) -> None:
    with pytest.raises(OSError):
        Terminal([str(tmp_path / "missing.exe")], folder=tmp_path, environment=dict(os.environ))
