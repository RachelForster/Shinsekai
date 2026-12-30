"""Using a program that only answers in a terminal: type into it and read its screen."""

from __future__ import annotations

import os
import re
import subprocess
import threading
import time
from pathlib import Path

from core.agent.subscriptions.programs import stop_tree

COLUMNS, ROWS = 120, 50
_CONTROL = re.compile(
    r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"  # Titles and links.
    r"|\x1b\[(?P<forward>[0-9]{0,4})C"  # ConPTY may skip blank columns instead of writing spaces.
    r"|\x1b\[[0-?]*[ -/]*[@-~]"  # Colours and other cursor moves.
    r"|\x1b[()][A-Z0-9]|\x1b[=>78]"
)


def _screen_text(data: bytes) -> str:
    def replace(control: re.Match[str]) -> str:
        count = control["forward"]
        if count is None:
            return ""
        return " " * min(COLUMNS, max(1, int(count or "1")))

    return _CONTROL.sub(replace, data.decode("utf-8", "replace"))


class _UnixConsole:
    def __init__(self, command: list[str], folder: Path, environment: dict[str, str]) -> None:
        import pty

        self._master, slave = pty.openpty()
        try:
            self._process = subprocess.Popen(
                command, stdin=slave, stdout=slave, stderr=slave, cwd=folder, env=environment, start_new_session=True
            )
        except OSError:
            os.close(self._master)
            raise
        finally:
            os.close(slave)
        self.pid = self._process.pid

    def read(self) -> bytes:
        try:
            return os.read(self._master, 65536)
        except OSError:  # Linux reports the end this way.
            return b""

    def write(self, data: bytes) -> None:
        os.write(self._master, data)

    def hang_up(self) -> None:
        self._process.wait()

    def close(self) -> None:
        os.close(self._master)


def _open(command: list[str], folder: Path, environment: dict[str, str]):
    if os.name != "nt":
        return _UnixConsole(command, folder, {**environment, "COLUMNS": str(COLUMNS), "LINES": str(ROWS)})
    from core.agent.subscriptions.pseudo_console import PseudoConsole

    return PseudoConsole(command, folder, environment, COLUMNS, ROWS)


class Terminal:
    """A program in a hidden terminal, ended with everything it started."""

    def __init__(self, command: list[str], *, folder: Path, environment: dict[str, str]) -> None:
        self._console = _open(command, folder, environment)
        self._data = bytearray()
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        while chunk := self._console.read():
            self._data.extend(chunk)

    def __enter__(self) -> Terminal:
        return self

    def type(self, text: str) -> None:
        self._console.write(text.encode("utf-8"))

    def text(self) -> str:
        """Everything printed so far, without colours and cursor moves."""
        return _screen_text(bytes(self._data))

    def wait_for(self, pattern: str, seconds: float) -> bool:
        deadline = time.monotonic() + seconds
        while not re.search(pattern, self.text(), re.S):
            if time.monotonic() > deadline or not self._reader.is_alive():
                return False
            time.sleep(0.1)
        return True

    def __exit__(self, *_: object) -> None:
        stop_tree(self._console.pid)
        self._console.hang_up()
        self._reader.join(5)
        self._console.close()


__all__ = ["Terminal"]
