"""Signing in to an installed agent with its own command, in a console window of its own.

The account and password are typed on the maker's page, which the agent opens; this
module only starts the agent and waits, so it never sees them.
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import threading
from typing import Literal

from core.agent.external_agents import agent_environment, find_external_agent
from core.agent.subscriptions.programs import stop_tree

SIGN_IN_COMMANDS: dict[str, tuple[str, ...]] = {
    "claude": ("auth", "login"),
    "codex": ("login",),
    "cursor": ("login",),
    "antigravity": ("login",),
    # Without such a command; its own page asks for the sign-in.
    "dsh": ("web",),
}
SIGN_IN_SECONDS = 900

SignInResult = Literal["done", "busy", "missing", "unsupported", "failed", "timeout"]


class SignIns:
    """The sign-in windows that are open now, at most one per agent."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._open: dict[str, subprocess.Popen | None] = {}

    def run(self, kind: str) -> SignInResult:
        """Open the window and wait until it is closed; whether it worked is for a new query to tell."""
        if os.name != "nt":
            return "unsupported"
        program = find_external_agent(kind) if kind in SIGN_IN_COMMANDS else None
        if program is None:
            return "missing"
        with self._lock:
            if kind in self._open:
                return "busy"
            self._open[kind] = None
        try:
            # An empty folder: some agents treat the one they start in as a project.
            with tempfile.TemporaryDirectory(prefix="agent-sign-in-", ignore_cleanup_errors=True) as folder:
                process = subprocess.Popen(
                    [str(program), *SIGN_IN_COMMANDS[kind]],
                    cwd=folder,
                    env=agent_environment(),
                    creationflags=subprocess.CREATE_NEW_CONSOLE,
                )
                with self._lock:
                    self._open[kind] = process
                try:
                    process.wait(SIGN_IN_SECONDS)
                except subprocess.TimeoutExpired:
                    stop_tree(process.pid)
                    process.wait()
                    return "timeout"
            return "done"
        except OSError:
            return "failed"
        finally:
            with self._lock:
                self._open.pop(kind, None)

    def finish(self, kind: str) -> None:
        """Close the window once the user is signed in; not every agent does that itself."""
        with self._lock:
            process = self._open.get(kind)
        if process is not None and process.poll() is None:
            stop_tree(process.pid)


__all__ = ["SIGN_IN_COMMANDS", "SignInResult", "SignIns"]
