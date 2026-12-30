"""One Agent session carried out by an installed coding agent.

The session lives where Pi's would (``<state_ref>/<session id>``) so the host gate
sees the same workspace. ``binding.json`` pins the session to its executor and keeps
the agent's own conversation id, so a follow-up task continues that conversation.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from core.agent.external_agents import EXTERNAL_AGENTS
from core.agent.ipc import fault
from core.agent.project import task_workspace
from sdk.agent import AgentSessionConfig, AgentTaskExecution

EXECUTOR_NAMES = {kind: spec.name for kind, spec in EXTERNAL_AGENTS.items()}
POLICY_REF = "agent:external"
POLICY_LIMIT = 65536


@dataclass
class ExternalSession:
    config: AgentSessionConfig
    kind: str
    executable: Path
    root: Path
    workspace: Path
    policy: str
    marker: dict = field(default_factory=dict)

    @property
    def state(self) -> dict:
        """The adapter's own saved values, such as the agent's conversation id."""
        return self.marker.setdefault("external", {})

    @property
    def has_run(self) -> bool:
        return bool(self.marker.get("hasRun"))

    def save(self) -> None:
        (self.root / "binding.json").write_text(json.dumps(self.marker, ensure_ascii=False), encoding="utf-8")


def _policy_text(options: dict) -> str:
    value = options.get("policies", {}).get(POLICY_REF)
    parts = value if isinstance(value, list) else [value]
    if not parts or any(not part or not Path(part).is_file() for part in parts):
        raise fault("INVALID_REQUEST", "The task policy for installed agents is unavailable")
    text = "\n\n".join(Path(part).read_text(encoding="utf-8").strip() for part in parts)
    if len(text.encode("utf-8")) > POLICY_LIMIT:
        raise fault("LIMIT_EXCEEDED", "The task policy exceeds its size limit")
    return text


def open_external_session(backend_options: dict, state_ref: str, config: AgentSessionConfig, model: dict) -> ExternalSession:
    kind = str(model.get("executor") or "")
    if kind not in EXECUTOR_NAMES:
        raise fault("CAPABILITY_UNSUPPORTED", "Unknown task executor")
    executable = Path(str(model.get("executable") or ""))
    if not str(model.get("executable") or "") or not executable.is_file():
        raise fault("BACKEND_UNAVAILABLE", f"{EXECUTOR_NAMES[kind]} is not installed on this computer")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", config.session_id):
        raise fault("INVALID_REQUEST", "Invalid session identifier")
    root = Path(state_ref).resolve() / config.session_id
    snapshot = {"session": config.to_wire(), "executor": kind}
    marker_file = root / "binding.json"
    if config.require_resume and not marker_file.is_file():
        raise fault("SESSION_RESUME_UNAVAILABLE", "The saved conversation binding is missing")
    root.mkdir(parents=True, exist_ok=True)
    workspace = task_workspace(config, root)
    if marker_file.exists():
        try:
            marker = json.loads(marker_file.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise fault("SESSION_RESUME_UNAVAILABLE", "Session snapshot is unreadable") from exc
        if not isinstance(marker, dict) or marker.get("snapshot") != snapshot:
            raise fault("SESSION_BACKEND_MISMATCH", "Session configuration no longer matches its snapshot")
        if config.require_resume:
            key = {"codex": "threadId", "claude": "claudeSessionId"}.get(kind, "sessionId")
            state = marker.get("external")
            saved = state.get(key) if isinstance(state, dict) else None
            if marker.get("hasRun") is not True or not isinstance(saved, str) or not saved.strip():
                raise fault("SESSION_RESUME_UNAVAILABLE", "The previous conversation id is missing")
    else:
        marker = {"snapshot": snapshot, "hasRun": False, "external": {}}
        marker_file.write_text(json.dumps(marker, ensure_ascii=False), encoding="utf-8")
    return ExternalSession(
        config=config,
        kind=kind,
        executable=executable.resolve(),
        root=root,
        workspace=workspace,
        policy=_policy_text(backend_options),
        marker=marker,
    )


def task_prompt(task: AgentTaskExecution) -> str:
    """The user's task and its context, kept as data even if it looks like a command."""
    text = task.request.input.text
    for context in task.request.context:
        if context.kind != "text":
            raise fault("CAPABILITY_UNSUPPORTED", "Context references must be materialized by the host")
        text += "\n\n" + json.dumps(context.to_wire(), ensure_ascii=False)
    return "<shinsekai-task>\n" + text + "\n</shinsekai-task>"


__all__ = ["EXECUTOR_NAMES", "ExternalSession", "open_external_session", "task_prompt"]
