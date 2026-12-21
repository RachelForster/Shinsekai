"""Starting, talking to and stopping an installed coding agent's process."""

from __future__ import annotations

import asyncio
import json
import os
import signal
import subprocess
from collections import deque
from collections.abc import AsyncIterator, Mapping, Sequence
from pathlib import Path

from core.agent.ipc import fault

LINE_LIMIT = 32 * 1024 * 1024
"""One JSON line may carry a whole file the agent read."""
STDERR_TAIL = 40
_DROPPED_ENV = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "CLAUDE_AGENT_SDK_VERSION")
_DROPPED_PREFIXES = ("SHINSEKAI_PI_",)


def child_environment(extra: Mapping[str, str] | None = None) -> dict[str, str]:
    """The worker's environment without Shinsekai's keys or a parent agent's markers."""
    env = {
        name: value
        for name, value in os.environ.items()
        if name not in _DROPPED_ENV and not name.startswith(_DROPPED_PREFIXES)
    }
    env.update(extra or {})
    return env


class AgentProcess:
    """A child speaking newline-delimited JSON on stdin/stdout."""

    def __init__(self, command: Sequence[str], *, cwd: Path, env: Mapping[str, str]) -> None:
        self.command = [str(part) for part in command]
        self.cwd = cwd
        self.env = dict(env)
        self.process: asyncio.subprocess.Process | None = None
        self.stderr_tail: deque[str] = deque(maxlen=STDERR_TAIL)
        self._stderr_task: asyncio.Task | None = None
        self._write_lock = asyncio.Lock()

    async def start(self) -> None:
        flags: dict = {}
        if os.name == "nt":
            flags["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            flags["start_new_session"] = True
        try:
            self.process = await asyncio.create_subprocess_exec(
                *self.command,
                cwd=str(self.cwd),
                env=self.env,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                limit=LINE_LIMIT,
                **flags,
            )
        except OSError as exc:
            raise fault("BACKEND_UNAVAILABLE", "The coding agent could not be started") from exc
        self._stderr_task = asyncio.create_task(self._drain_stderr())

    async def _drain_stderr(self) -> None:
        stream = self.process.stderr if self.process else None
        if stream is None:
            return
        while True:
            line = await stream.readline()
            if not line:
                return
            text = line.decode("utf-8", "replace").rstrip()
            if text:
                self.stderr_tail.append(text[:1000])

    async def send(self, message: Mapping) -> None:
        if self.process is None or self.process.stdin is None or self.process.returncode is not None:
            raise fault("WORKER_LOST", "The coding agent is no longer running")
        body = json.dumps(message, ensure_ascii=False, allow_nan=False).encode("utf-8") + b"\n"
        async with self._write_lock:
            try:
                self.process.stdin.write(body)
                await self.process.stdin.drain()
            except (ConnectionError, OSError) as exc:
                raise fault("WORKER_LOST", "The coding agent is no longer running") from exc

    async def messages(self) -> AsyncIterator[dict]:
        """Each JSON object the agent prints; other lines are skipped. Ends with the output."""
        stream = self.process.stdout if self.process else None
        if stream is None:
            return
        while True:
            try:
                line = await stream.readline()
            except (asyncio.LimitOverrunError, ValueError) as exc:
                raise fault("LIMIT_EXCEEDED", "The coding agent sent an oversized message") from exc
            if not line:
                return
            try:
                message = json.loads(line.decode("utf-8", "replace"))
            except ValueError:
                continue
            if isinstance(message, dict):
                yield message

    async def close_input(self) -> None:
        if self.process and self.process.stdin and not self.process.stdin.is_closing():
            self.process.stdin.close()

    async def stop(self, grace: float = 2.0) -> None:
        """Ask nicely by closing stdin, then end the whole process tree."""
        process = self.process
        if process is None:
            return
        await self.close_input()
        if process.returncode is None:
            try:
                await asyncio.wait_for(process.wait(), grace)
            except asyncio.TimeoutError:
                await _kill_tree(process)
        if self._stderr_task is not None:
            self._stderr_task.cancel()
            await asyncio.gather(self._stderr_task, return_exceptions=True)

    def last_error_lines(self, count: int = 5) -> str:
        return "\n".join(list(self.stderr_tail)[-count:])


async def _kill_tree(process: asyncio.subprocess.Process) -> None:
    if os.name == "nt":
        killer = await asyncio.create_subprocess_exec(
            "taskkill", "/T", "/F", "/PID", str(process.pid),
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        await killer.wait()
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    try:
        await asyncio.wait_for(process.wait(), 5)
    except asyncio.TimeoutError:
        process.kill()


__all__ = ["AgentProcess", "LINE_LIMIT", "child_environment"]
