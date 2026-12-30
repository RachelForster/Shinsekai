"""Installing a coding agent from its maker, after the user has seen exactly what will run.

``prepare`` reads what would be installed and hands out a one-time ticket; ``install``
runs that and nothing else. A maker's script is run as the maker documents it, from
the very text whose checksum was shown.
"""

from __future__ import annotations

import hashlib
import json
import secrets
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from core.agent.external_agents import agent_environment, find_external_agent
from core.agent.program_search import find_program

REGISTRY = "https://registry.npmjs.org/"
PACKAGES = {"claude": "@anthropic-ai/claude-code", "codex": "@openai/codex", "dsh": "@deepseek-ai/dsh"}
SETUP_SCRIPTS = {
    "claude": "@anthropic-ai/claude-code",
    "dsh": "@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs",
}
"""Packages whose own setup step is needed; npm 11 and later skips every step not named."""
SCRIPTS = {
    "cursor": "https://cursor.com/install?win32=true",
    "antigravity": "https://antigravity.google/cli/install.ps1",
}
TICKET_SECONDS = 300
INSTALL_SECONDS = 900
SCRIPT_LIMIT = 2_000_000
ERROR_CODES = (
    "EBADENGINE", "EACCES", "EPERM", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EEXIST", "ENOSPC",
)  # fmt: skip


class _SameSite(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only within the maker's own site."""

    def redirect_request(self, request, fp, code, message, headers, url):
        if not url.startswith("https://") or urllib.request.Request(url).host != request.host:
            return None
        return super().redirect_request(request, fp, code, message, headers, url)


def _download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 subscription-viewer"})
    with urllib.request.build_opener(_SameSite()).open(request, timeout=30) as response:
        content = response.read(SCRIPT_LIMIT + 1)
    if len(content) > SCRIPT_LIMIT:
        raise ValueError("too large")
    return content


def _run(command: list[str], folder: str) -> tuple[int, str]:
    done = subprocess.run(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        cwd=folder,
        env=agent_environment(),
        timeout=INSTALL_SECONDS,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        check=False,
    )
    return done.returncode, done.stdout.decode("utf-8", "replace")


class Installer:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pending: tuple[str, str, dict, bytes, float] | None = None

    @staticmethod
    def _plan(kind: str) -> tuple[dict, bytes]:
        if kind in PACKAGES:
            if find_program("npm") is None:
                return {"error": "node"}, b""
            package = PACKAGES[kind]
            latest = json.loads(_download(f"{REGISTRY}{package.replace('/', '%2F')}/latest"))
            return {"package": package, "version": str(latest["version"]), "source": REGISTRY}, b""
        script = _download(SCRIPTS[kind])
        return {"source": SCRIPTS[kind], "sha256": hashlib.sha256(script).hexdigest()}, script

    def prepare(self, kind: str) -> dict:
        with self._lock:
            self._pending = None
            if kind not in PACKAGES and kind not in SCRIPTS:
                return {"error": "invalid"}
            if find_external_agent(kind) is not None:
                return {"error": "exists"}
            try:
                plan, script = self._plan(kind)
            except (OSError, ValueError, KeyError, urllib.error.URLError):
                return {"error": "offline"}
            if "error" in plan:
                return plan
            ticket = secrets.token_hex(24)
            self._pending = (kind, ticket, plan, script, time.monotonic() + TICKET_SECONDS)
            return {**plan, "ticket": ticket}

    def install(self, kind: str, ticket: str) -> dict:
        if not self._lock.acquire(blocking=False):
            return {"error": "busy"}
        try:
            pending, self._pending = self._pending, None
            if not pending or pending[:2] != (kind, ticket) or time.monotonic() > pending[4]:
                return {"error": "expired"}
            return self._install(kind, pending[2], pending[3])
        except subprocess.TimeoutExpired:
            return {"error": "timeout"}
        except (OSError, ValueError):
            return {"error": "failed"}
        finally:
            self._lock.release()

    @staticmethod
    def _install(kind: str, plan: dict, script: bytes) -> dict:
        with tempfile.TemporaryDirectory(prefix="agent-install-", ignore_cleanup_errors=True) as folder:
            if kind in PACKAGES:
                npm = str(find_program("npm"))
                package = f"{plan['package']}@{plan['version']}"
                command = [npm, "install", "--global", f"--registry={REGISTRY}", "--no-audit", "--no-fund"]
                if kind in SETUP_SCRIPTS:
                    command.append(f"--allow-scripts={SETUP_SCRIPTS[kind]}")
                command.append(package)
            else:
                file = Path(folder) / "install.txt"
                file.write_bytes(script)
                path = str(file).replace("'", "''")
                # The makers' own instruction is "irm <url> | iex"; this is the same with the text already shown.
                run = f"Invoke-Expression ([IO.File]::ReadAllText('{path}'))"
                command = ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", run]
            code, output = _run(command, folder)
        if code:
            return {"error": next((name for name in ERROR_CODES if name in output), "failed")}
        return {} if find_external_agent(kind) is not None else {"error": "notFound"}


__all__ = ["Installer", "PACKAGES", "SCRIPTS"]
