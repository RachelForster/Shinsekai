"""Pi child launch: per-run tool and model files, environment and command line."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

from core.agent.ipc import fault
from core.agent.project import task_workspace
from core.paths import resource_path


# Built-ins shipped by the pinned Pi runtime, alongside profile-selected host tools.
PI_BUILTIN_TOOLS = ("read", "bash", "powershell", "edit", "write", "grep", "find", "ls")
PRIMARY_KEY_ENV = "SHINSEKAI_PI_API_KEY"


@dataclass
class PiLaunch:
    command: list[str]
    env: dict[str, str]
    workspace: Path
    model: dict


def build_pi_command(
    executable: Path,
    session,
    model_id: str,
    native_names: list[str],
    builtin_tools: tuple[str, ...] = PI_BUILTIN_TOOLS,
) -> list[str]:
    # ``--no-approve`` is Pi's project-trust override (``projectTrustOverride=false``):
    # it never loads workspace-supplied extensions or settings. It does not grant or
    # deny tool calls; Pi 1.0.4 has no per-call approval. The host extension's
    # ``tool_call`` gate is what checks native tools before they run.
    command = [
        str(executable),
        "--mode",
        "rpc",
        "--provider",
        "shinsekai",
        "--model",
        model_id,
        "--session-id",
        session.config.session_id,
        "--session-dir",
        str(session.root / "native"),
        "--no-extensions",
        "--no-skills",
        "--no-prompt-templates",
        "--no-themes",
        "--no-context-files",
        "--no-mcp",
        "--no-approve",
        "--extension",
        str(resource_path("ai/agent/backends/pi_host_tools.ts")),
        "--system-prompt",
        str(session.root / "policy.md"),
    ]
    command += ["--tools", ",".join((*builtin_tools, *native_names))]
    command += ["--thinking", session.model.get("thinkingLevel", "off")]
    for path in session.marker["skills"]:
        command += ["--skill", path]
    return command


def prepare_pi_launch(
    executable: Path,
    session,
    tools,
    native_names: list[str],
    token: str,
    *,
    builtin_tools: tuple[str, ...] = PI_BUILTIN_TOOLS,
    tool_gate: bool = False,
) -> PiLaunch:
    """Write the run's tool and model files and build the Pi child launch."""
    agent_dir = session.root / "agent"
    workspace = task_workspace(session.config, session.root)
    agent_dir.mkdir(exist_ok=True)
    tools_file = session.root / "tools.json"
    tools_file.write_text(
        json.dumps(
            [
                {**tool.to_wire(), "nativeName": name}
                for tool, name in zip(tools, native_names)
            ]
        ),
        encoding="utf-8",
    )
    model = {
        key: value
        for key, value in session.model.items()
        if key not in ("baseUrl", "api", "thinkingLevel")
    }
    (agent_dir / "models.json").write_text(
        json.dumps(
            {
                "providers": {
                    "shinsekai": {
                        "baseUrl": session.model["baseUrl"],
                        "api": session.model["api"],
                        "apiKey": "$SHINSEKAI_PI_API_KEY",
                        "models": [model],
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    env = os.environ.copy()
    # The worker holds one key per distinct profile model; Pi only gets its own.
    key = env.get(getattr(session, "key_env", PRIMARY_KEY_ENV), "")
    for name in [name for name in env if name.startswith(PRIMARY_KEY_ENV)]:
        del env[name]
    if not key:
        raise fault(
            "AUTH_REQUIRED", "Pi worker has no configured provider credential"
        )
    env.update(
        {
            PRIMARY_KEY_ENV: key,
            "PI_CODING_AGENT_DIR": str(agent_dir),
            "SHINSEKAI_PI_TOOLS": str(tools_file),
            "SHINSEKAI_PI_HOST_TOKEN": token,
            "SHINSEKAI_PI_TOOL_GATE": "1" if tool_gate else "0",
        }
    )
    command = build_pi_command(
        executable, session, model["id"], native_names, builtin_tools
    )
    return PiLaunch(command=command, env=env, workspace=workspace, model=model)
