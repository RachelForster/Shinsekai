"""Running an installed agent's own commands without a window, and never for long."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import threading
from collections.abc import Sequence
from pathlib import Path

from core.agent.external_agents import agent_environment

_WINDOWS = os.name == "nt"
NEUTRAL_FOLDER = Path(os.environ.get("SystemRoot", "C:/Windows")) if _WINDOWS else Path("/")
"""Not a project, so no project settings of an agent apply."""
_FLAGS = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if _WINDOWS else {"start_new_session": True}


def json_object(text: object) -> dict:
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _environment() -> dict[str, str]:
    return agent_environment({"NO_COLOR": "1", "DISABLE_AUTOUPDATER": "1"})


def stop_tree(pid: int) -> None:
    """End a process with its children; a ``.cmd`` launcher is only the parent of the real one."""
    if _WINDOWS:
        kill = ["taskkill", "/T", "/F", "/PID", str(pid)]
        subprocess.run(
            kill, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, **_FLAGS
        )
    else:
        try:
            os.killpg(pid, signal.SIGKILL)
        except OSError:
            pass


def _stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        stop_tree(process.pid)
    if process.poll() is None:
        process.kill()


def run(command: Sequence[object], timeout: float = 14, *, keep_input: bool = False) -> tuple[int, str, str]:
    """Exit code, stdout and stderr; raises ``subprocess.TimeoutExpired``.

    ``keep_input`` is for a server that would stop as soon as its input ends.
    """
    source, hold = os.pipe() if keep_input else (subprocess.DEVNULL, None)
    try:
        process = subprocess.Popen(
            [str(part) for part in command],
            stdin=source,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=NEUTRAL_FOLDER,
            env=_environment(),
            **_FLAGS,
        )
        try:
            out, err = process.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            _stop(process)
            process.communicate()
            raise
    finally:
        if hold is not None:
            os.close(source)
            os.close(hold)
    return process.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


class JsonLines:
    """A program that answers one JSON request per line, such as ``codex app-server``."""

    def __init__(self, command: Sequence[object], *, timeout: float, cwd: Path = NEUTRAL_FOLDER) -> None:
        self._process = subprocess.Popen(
            [str(part) for part in command],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=cwd,
            env=_environment(),
            **_FLAGS,
        )
        self._timer = threading.Timer(timeout, _stop, [self._process])
        self._timer.daemon = True
        self._timer.start()
        self._last_id = 0

    def __enter__(self) -> JsonLines:
        return self

    def send(self, message: dict) -> None:
        self._process.stdin.write((json.dumps(message) + "\n").encode("utf-8"))
        self._process.stdin.flush()

    def request(self, method: str, params: dict | None = None, **extra: object) -> dict:
        """The result, or ``{}`` after an error or when the program ended."""
        self._last_id += 1
        self.send({**extra, "id": self._last_id, "method": method, **({} if params is None else {"params": params})})
        for line in self._process.stdout:
            reply = json_object(line)
            if reply.get("id") == self._last_id and "method" not in reply:
                result = reply.get("result")
                return result if isinstance(result, dict) else {}
        return {}

    def __exit__(self, *_: object) -> None:
        self._timer.cancel()
        _stop(self._process)
        self._process.wait()
        for stream in (self._process.stdin, self._process.stdout):
            try:
                stream.close()
            except OSError:
                pass


__all__ = ["JsonLines", "json_object", "run", "stop_tree"]
