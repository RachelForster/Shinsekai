"""Execution profiles of the task manager (plan section 8.3).

- ``basic``: the assistant drawer (``runtime.ASSISTANT_PROFILE``): main chat
  model, every built-in tool and no budget, behind the same host gate.
- ``quick``: small jobs on the ``agent_quick`` model. Reads within the scope and
  edits at most one file; no shell and no whole-file ``write``. At its budget,
  on a second file or when it declares ``ESCALATE: <reason>`` it is handed to
  ``deep`` once.
- ``deep``: the full executor on the ``agent_main`` model. Every built-in tool
  passes the same permission gate; at its budget it asks the user to continue.

Every profile runs each built-in tool call through the host gate
(``check_native_tool``) before it executes. Time the user spends answering a
permission card is not counted against the wall-time budget, and the input
timeout leaves time to read the card.
"""

from __future__ import annotations

from sdk.agent import AgentLimits
from application.agent.management import AgentProfile
from application.agent.skills import BUNDLED_SKILL_REFS

QUICK_NATIVE_TOOLS = ("read", "grep", "find", "ls", "edit")
DEEP_NATIVE_TOOLS = ("read", "bash", "powershell", "edit", "write", "grep", "find", "ls")
EXECUTOR_INPUT_TIMEOUT_MS = 10 * 60_000
"""Long enough to read a permission card before it expires (and is declined)."""

QUICK_PROFILE = AgentProfile(
    profile_id="quick",
    system_policy_ref="agent:quick",
    skill_refs=BUNDLED_SKILL_REFS,
    limits=AgentLimits(wall_time_ms=120_000, max_tool_calls=12),
    use_current_limits=True,
    native_tools=QUICK_NATIVE_TOOLS,
    tool_gate=True,
    single_write_target=True,
    budget_exhausted="escalate",
    escalate_to="deep",
    input_timeout_ms=EXECUTOR_INPUT_TIMEOUT_MS,
)

DEEP_PROFILE = AgentProfile(
    profile_id="deep",
    system_policy_ref="agent:deep",
    skill_refs=BUNDLED_SKILL_REFS,
    limits=AgentLimits(wall_time_ms=30 * 60_000, max_tool_calls=80),
    use_current_limits=True,
    native_tools=DEEP_NATIVE_TOOLS,
    tool_gate=True,
    budget_exhausted="ask",
    input_timeout_ms=EXECUTOR_INPUT_TIMEOUT_MS,
)

EXECUTOR_PROFILES = (QUICK_PROFILE, DEEP_PROFILE)

__all__ = [
    "DEEP_NATIVE_TOOLS",
    "DEEP_PROFILE",
    "EXECUTOR_INPUT_TIMEOUT_MS",
    "EXECUTOR_PROFILES",
    "QUICK_NATIVE_TOOLS",
    "QUICK_PROFILE",
]
