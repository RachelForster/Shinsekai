"""Host gate for a backend's built-in tools (for example Pi's ``read`` or ``edit``).

A backend that runs its own file tools asks the host before every call and
reports the outcome afterwards. The host may rewrite path arguments to the
exact real path it checked, block the call, or ask the user first. A blocked
call never runs; a backend that cannot reach the gate must block, not allow.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from pydantic import ConfigDict, Field, StrictBool

from sdk.agent.types import AgentContract, AgentJsonObject, _Identifier, _NonNegativeInt


EXTERNAL_STEP_TOOL = "external_step"
"""Check of a step an installed coding agent's own settings want confirmed (an MCP
tool, a web fetch...). Arguments: ``agent``, ``tool`` and ``target``, shown to the
user; the permission level decides whether to ask. Never settled."""


class AgentNativeToolCheck(AgentContract):
    model_config = ConfigDict(extra="forbid")

    call_id: _Identifier
    tool_name: _Identifier
    arguments: AgentJsonObject = Field(default_factory=dict)
    process_id: _NonNegativeInt | None = None
    """Process that will execute the tool, so a handoff can confirm it exited."""
    operation_id: _Identifier | None = None
    """Original executor call shared by separately checked parts of a single operation."""
    more_checks: StrictBool = False
    """An all-or-nothing batch cannot run until its final check passes."""


class AgentNativeToolVerdict(AgentContract):
    call_id: _Identifier
    allow: StrictBool
    arguments: AgentJsonObject | None = None
    """Replacement arguments the tool must run with when allowed."""
    reason: str = ""
    """Short English text returned to the model when the call is blocked."""


class AgentNativeToolSettlement(AgentContract):
    model_config = ConfigDict(extra="forbid")

    call_id: _Identifier
    tool_name: _Identifier
    is_error: StrictBool = False


@runtime_checkable
class AgentNativeToolGate(Protocol):
    """Optional host-port extension used when ``AgentTaskExecution.tool_gate`` is set."""

    async def check_native_tool(self, request: AgentNativeToolCheck) -> AgentNativeToolVerdict: ...
    async def settle_native_tool(self, request: AgentNativeToolSettlement) -> None: ...


__all__ = [
    "EXTERNAL_STEP_TOOL",
    "AgentNativeToolCheck",
    "AgentNativeToolGate",
    "AgentNativeToolSettlement",
    "AgentNativeToolVerdict",
]
