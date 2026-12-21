"""Coding agents installed on this computer that can carry out a task for the assistant.

Each runs on the user's own sign-in in that program; Shinsekai holds no key for it.
This module only finds the program; the adapters live in ``ai/agent/backends/external``.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from core.agent.program_search import find_program, search_path

_DROPPED_ENV = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "CLAUDE_AGENT_SDK_VERSION")
_DROPPED_PREFIXES = ("SHINSEKAI_PI_",)


@dataclass(frozen=True)
class ExternalAgentSpec:
    kind: str
    """The name a delegated task uses for it (``executor``)."""
    command: str
    """Name of the program."""
    folders: tuple[str, ...] = ()
    """Where its own installer puts it."""


EXTERNAL_AGENTS: dict[str, ExternalAgentSpec] = {
    "claude": ExternalAgentSpec("claude", "claude"),
    "codex": ExternalAgentSpec("codex", "codex", ("$LOCALAPPDATA/Programs/OpenAI/Codex/bin",)),
    "antigravity": ExternalAgentSpec("antigravity", "agy", ("$LOCALAPPDATA/agy/bin",)),
    "cursor": ExternalAgentSpec("cursor", "cursor-agent", ("$LOCALAPPDATA/cursor-agent",)),
    "dsh": ExternalAgentSpec("dsh", "dsh"),
}


def find_external_agent(kind: str) -> Path | None:
    """The program for ``kind``, or ``None`` when it is not installed."""
    spec = EXTERNAL_AGENTS.get(kind)
    return find_program(spec.command, spec.folders) if spec else None


def agent_environment(extra: Mapping[str, str] | None = None) -> dict[str, str]:
    """This process's environment without Shinsekai's keys or a parent agent's markers.

    With today's search path, so that a program finds what was installed meanwhile, such as Node.js.
    """
    env = {
        name: value
        for name, value in os.environ.items()
        if name not in _DROPPED_ENV and not name.startswith(_DROPPED_PREFIXES)
    }
    env["PATH"] = os.pathsep.join(search_path())
    env.update(extra or {})
    return env


__all__ = ["EXTERNAL_AGENTS", "ExternalAgentSpec", "agent_environment", "find_external_agent"]
