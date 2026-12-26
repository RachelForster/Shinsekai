"""One query per installed agent; a failure only marks that agent."""

from __future__ import annotations

import re
import subprocess
import time

from core.agent.external_agents import EXTERNAL_AGENTS, find_external_agent
from core.agent.subscriptions import antigravity, claude, codex, cursor, dsh
from core.agent.subscriptions.model import Subscription
from core.agent.subscriptions.programs import run

_READERS = {
    "claude": claude.read,
    "codex": codex.read,
    "antigravity": antigravity.read,
    "cursor": cursor.read,
    "dsh": dsh.read,
}
SUBSCRIPTION_KINDS: tuple[str, ...] = tuple(kind for kind in EXTERNAL_AGENTS if kind in _READERS)
_VERSION = re.compile(r"\b\d+\.\d+\.\d+(?:[-.][\w.-]+)?")


def query_subscription(kind: str) -> Subscription:
    """Ask the agent itself; takes a few seconds, up to about a minute when it does not answer."""
    if kind not in _READERS:
        raise ValueError(f"unknown agent: {kind}")
    found = Subscription(kind)
    program = find_external_agent(kind)
    if program is None:
        found.login = "no"
        return found
    found.installed = True
    try:
        code, out, err = run([program, "--version"])
        version = _VERSION.search(out + err)
        if code == 0 and version:
            found.version = version[0]
        _READERS[kind](str(program), found)
    except subprocess.TimeoutExpired:
        found.problem = "timeout"
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        found.problem = "failed"
    found.checked_at = int(time.time())
    return found


__all__ = ["SUBSCRIPTION_KINDS", "query_subscription"]
