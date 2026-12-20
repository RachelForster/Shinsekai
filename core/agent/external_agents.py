"""Coding agents installed on this computer that can carry out a task for the assistant.

Each runs on the user's own sign-in in that program; Shinsekai holds no key for it.
This module only finds the program; the adapters live in ``ai/agent/backends/external``.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class ExternalAgentSpec:
    kind: str
    """The name a delegated task uses for it (``executor``)."""
    command: str
    """Name looked up on ``PATH``."""
    fallbacks: tuple[str, ...]
    """Usual install places, relative to the user's home folder."""


EXTERNAL_AGENTS: dict[str, ExternalAgentSpec] = {
    "claude": ExternalAgentSpec("claude", "claude", (".local/bin/claude.exe", ".local/bin/claude")),
    "codex": ExternalAgentSpec(
        "codex",
        "codex",
        ("AppData/Local/Programs/OpenAI/Codex/bin/codex.exe", ".local/bin/codex"),
    ),
    "antigravity": ExternalAgentSpec(
        "antigravity", "agy", ("AppData/Local/agy/bin/agy.exe", ".local/bin/agy")
    ),
    "cursor": ExternalAgentSpec(
        "cursor",
        "cursor-agent",
        ("AppData/Local/cursor-agent/cursor-agent.cmd", ".local/bin/cursor-agent"),
    ),
    "dsh": ExternalAgentSpec("dsh", "dsh", ("AppData/Roaming/npm/dsh.cmd", ".npm-global/bin/dsh")),
}


def find_external_agent(kind: str) -> Path | None:
    """The program for ``kind``, or ``None`` when it is not installed."""
    spec = EXTERNAL_AGENTS.get(kind)
    if spec is None:
        return None
    found = shutil.which(spec.command)
    if found:
        return Path(found).resolve()
    home = Path(os.path.expanduser("~"))
    for relative in spec.fallbacks:
        candidate = home / relative
        if candidate.is_file():
            return candidate.resolve()
    return None


__all__ = ["EXTERNAL_AGENTS", "ExternalAgentSpec", "find_external_agent"]
