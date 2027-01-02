"""Coding agents installed on this computer that can carry out a task for the assistant.

Each runs on the user's own sign-in in that program; Shinsekai holds no key for it.
This module only finds the program; the adapters live in ``ai/agent/backends/external``.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from core.agent.program_search import find_program, search_path

if TYPE_CHECKING:
    from sdk.agent import AgentBackendCapabilities, AgentBackendDescriptor, AgentSessionConfig

_DROPPED_ENV = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "CLAUDE_AGENT_SDK_VERSION")
_DROPPED_PREFIXES = ("SHINSEKAI_PI_",)


@dataclass(frozen=True)
class ExternalAgentSpec:
    kind: str
    """The name a delegated task uses for it (``executor``)."""
    command: str
    """Name looked up on ``PATH``."""
    folders: tuple[str, ...]
    """Usual installation folders."""
    name: str
    gate: str | None = None
    """The native permission events the adapter actually receives."""
    reports_cost: bool = False


PROGRAMS: dict[str, ExternalAgentSpec] = {
    "claude": ExternalAgentSpec(
        "claude", "claude", (),
        "Claude Code", "pre_tool_hook", True,
    ),
    "codex": ExternalAgentSpec(
        "codex",
        "codex",
        ("$LOCALAPPDATA/Programs/OpenAI/Codex/bin",),
        "Codex", "app_server_approval",
    ),
    "antigravity": ExternalAgentSpec(
        "antigravity", "agy", ("$LOCALAPPDATA/agy/bin",),
        "Antigravity", "acp_permission",
    ),
    "cursor": ExternalAgentSpec(
        "cursor", "cursor-agent", ("$LOCALAPPDATA/cursor-agent",),
        "Cursor Agent", "pre_tool_hook",
    ),
    "dsh": ExternalAgentSpec("dsh", "dsh", (), "DeepSeek Harness", "acp_permission"),
}
EXTERNAL_AGENTS = {kind: spec for kind, spec in PROGRAMS.items() if spec.gate}
EXECUTOR_KINDS = ("builtin", *EXTERNAL_AGENTS)
"""Every ``executor`` that can take a task."""
PLAN_TOOL = "shinsekai.plan"
PROVIDER_DEFAULT = "provider-default"


def installation_ref(kind: str, executable: Path) -> str:
    """Keep the original path fingerprint so queued pre-registry tasks still match."""
    data = {"executor": kind, "executable": str(executable)}
    digest = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode())
    return f"external:{kind}:{digest.hexdigest()[:24]}"


def session_executor(session: AgentSessionConfig) -> tuple[str, str | None]:
    """Read legacy references only when the explicit binding is absent."""
    if session.executor_id is None and session.model_ref.startswith("external:"):
        return session.model_ref.split(":", 2)[1], session.model_ref
    return session.executor_id or "builtin", session.executor_ref


def require_executor(kind: str) -> None:
    """Refuse a name without an adapter; in requests and stored sessions it is an open identifier."""
    if kind not in EXECUTOR_KINDS:
        from core.agent.ipc import fault

        raise fault(
            "CAPABILITY_UNSUPPORTED",
            f"No task adapter for executor {kind!r}. Known executors: {', '.join(EXECUTOR_KINDS)}",
            details={"reason": "executor_unknown", "executor": kind},
        )


def executor_capabilities(kind: str) -> AgentBackendCapabilities:
    """The same limits apply to discovery, admission and the actual worker handshake."""
    from sdk.agent import AgentBackendCapabilities

    require_executor(kind)
    spec = EXTERNAL_AGENTS.get(kind)
    return AgentBackendCapabilities(
        host_tools=True,
        tool_policy_enforcement=True,
        streaming_text=True,
        interactive_input=True,
        native_session_resume=True,
        usage_reporting=True,
        activity_reporting=True,
        host_tool_names=(PLAN_TOOL,) if spec else None,
        native_permission_scope=spec.gate if spec else "each_native_tool",
        cost_reporting=bool(spec and spec.reports_cost),
    )


def executor_descriptor(kind: str, version: str) -> AgentBackendDescriptor:
    from sdk.agent import AgentBackendDescriptor

    return AgentBackendDescriptor(
        backend_id="pi", version=version, availability="ready", executor_id=kind,
        capabilities=executor_capabilities(kind),
    )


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


__all__ = [
    "agent_environment", "EXECUTOR_KINDS", "EXTERNAL_AGENTS", "PROGRAMS", "PLAN_TOOL", "PROVIDER_DEFAULT",
    "ExternalAgentSpec", "executor_capabilities", "executor_descriptor", "find_external_agent", "installation_ref",
    "require_executor", "session_executor",
]
