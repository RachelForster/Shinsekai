"""The check every Cursor step waits for, reached through Cursor's own hooks.

Over ACP Cursor asks before commands and deletes but not before it writes a file.
Its ``preToolUse`` hook runs before every step, so the task gets a private Cursor
data folder whose hook (``cursor_hook``) puts each one to ``CursorGate``; it is gone
after the task. The hook is marked fail-closed: when it cannot run, Cursor runs nothing.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path

from ai.agent.backends.external.cursor_hook import VARIABLE
from ai.agent.backends.external.process import LINE_LIMIT
from core.agent.ipc import fault

HOOK_TIMEOUT_S = 3600
"""Cursor's longest wait for a hook: the user may be away while a card is open."""
PATH_LIMIT = 250
"""Cursor runs the hook in its folder, and Windows starts nothing in a folder deeper than this."""
_SHELL_VARIABLES = ("SHELL", "MSYSTEM", "EXEPATH")
"""Set by a Git Bash parent; Cursor would then run its PowerShell hook line in bash."""


def project_folder(workspace: str) -> str:
    """The name Cursor gives a project's own folder in its data folder."""
    return re.sub(r"-+", "-", re.sub(r"[^a-zA-Z0-9]", "-", workspace)).strip("-")


def _interpreter() -> Path:
    """A Python with a console's stdin and stdout, also when this one runs without a window."""
    current = Path(sys.executable)
    console = current.with_name("python.exe")
    return console if current.name.lower() == "pythonw.exe" and console.is_file() else current


def hook_command(windows: bool = os.name == "nt") -> str:
    """The hook's command line in the shell Cursor uses for hooks."""
    script = Path(__file__).with_name("cursor_hook.py")
    if windows:
        python, script_path = (str(path).replace("'", "''") for path in (_interpreter(), script))
        return f"& '{python}' -I -S '{script_path}'"
    python, script_path = (str(path).replace("'", "'\\''") for path in (_interpreter(), script))
    return f"'{python}' -I -S '{script_path}'"


class CursorGate:
    def __init__(self) -> None:
        self.check: Callable[[dict], Awaitable[str | None]] | None = None
        """Judges one step: ``None`` lets it run, a text says why not."""
        self.scratch: Path | None = None
        """Cursor's folder for long tool output; nothing in it steers Cursor."""
        self._data_folder: Path | None = None
        self._token = secrets.token_urlsafe(24)
        self._server: asyncio.Server | None = None
        self._turn = asyncio.Lock()

    async def open(self, workspace: str) -> dict[str, str]:
        """Start listening and write the hook; returns the environment Cursor needs."""
        # The folder's name holds the whole workspace path again, so it starts from a short place.
        self._data_folder = data_folder = Path(tempfile.mkdtemp(prefix="cursor-"))
        project = data_folder / "projects" / project_folder(workspace)
        hooks, self.scratch = project / ".cursor" / "hooks.json", project / "agent-tools"
        if os.name == "nt" and len(str(hooks.parent)) > PATH_LIMIT:
            raise fault("BACKEND_UNAVAILABLE", "Shinsekai's data folder is too deep for Cursor to work in")
        step = {"command": hook_command(), "failClosed": True, "timeout": HOOK_TIMEOUT_S}
        hooks.parent.mkdir(parents=True)
        hooks.write_text(json.dumps({"version": 1, "hooks": {"preToolUse": [step]}}), encoding="utf-8")
        self._server = await asyncio.start_server(self._answer, "127.0.0.1", 0, limit=LINE_LIMIT)
        port = self._server.sockets[0].getsockname()[1]
        return {"CURSOR_DATA_DIR": str(data_folder), VARIABLE: f"{port}:{self._token}"}

    async def _answer(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request = json.loads(await reader.readline())
            if not isinstance(request, dict) or not secrets.compare_digest(str(request.get("token")), self._token):
                return
            call = request.get("call")
            if self.check is None or not isinstance(call, dict):
                reason = "Shinsekai is not ready to check this step."
            else:
                async with self._turn:  # One question at a time.
                    reason = await self.check(call)
            answer = {"permission": "allow"} if reason is None else {"permission": "deny", "reason": reason}
            writer.write(json.dumps(answer).encode("ascii") + b"\n")
            await writer.drain()
        except (OSError, ValueError):
            pass  # The hook takes a closed connection as no.
        finally:
            writer.close()

    async def close(self) -> None:
        server, self._server = self._server, None
        if server is not None:
            server.close()
        folder, self._data_folder = self._data_folder, None
        if folder is not None:
            await asyncio.to_thread(shutil.rmtree, folder, ignore_errors=True)


def cursor_environment(base: Mapping[str, str]) -> dict[str, str]:
    """``base`` without what would make Cursor pick another shell for its hooks."""
    dropped = _SHELL_VARIABLES if os.name == "nt" else ()
    return {name: value for name, value in base.items() if name.upper() not in dropped}


__all__ = ["CursorGate", "cursor_environment", "hook_command", "project_folder"]
