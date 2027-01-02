"""Signing out of an installed agent through its own command; its saved sign-in is removed by itself."""

from __future__ import annotations

import subprocess
from typing import Literal

from core.agent.external_agents import find_external_agent
from core.agent.subscriptions import dsh
from core.agent.subscriptions.programs import run

SIGN_OUT_COMMANDS: dict[str, tuple[str, ...]] = {
    "claude": ("auth", "logout"),
    "codex": ("logout",),
    "cursor": ("logout",),
    "antigravity": ("logout",),
}
SIGN_OUT_SECONDS = 30


def sign_out(kind: str) -> Literal["done", "missing", "failed"]:
    program = find_external_agent(kind) if kind == "dsh" or kind in SIGN_OUT_COMMANDS else None
    if program is None:
        return "missing"
    try:
        if kind == "dsh":
            return "done" if dsh.sign_out(str(program)) else "failed"
        return "done" if run([program, *SIGN_OUT_COMMANDS[kind]], SIGN_OUT_SECONDS)[0] == 0 else "failed"
    except (OSError, ValueError, subprocess.SubprocessError):
        return "failed"


__all__ = ["SIGN_OUT_COMMANDS", "sign_out"]
