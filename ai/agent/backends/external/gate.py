"""Puts an installed coding agent's tool calls through the host's permission gate.

The host gate (``host.native.check``) knows Pi's built-in tool names. An adapter
translates its agent's call into one of them (``read``, ``grep``, ``find``, ``ls``,
``edit``, ``write``, ``bash``, ``powershell``) with the same argument names
(``path``, ``command``, ``content``, ``edits=[{oldText, newText}]``, ``pattern``,
``glob``). The gate then applies the user's permission level, asks the user
through the option box when it must, refuses files that hold keys and records
writes ahead, exactly as it does for Pi. A call the gate cannot see is refused.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from core.agent.external_agents import PLAN_TOOL
from sdk.agent import (
    EXTERNAL_STEP_TOOL,
    AgentHostToolCall,
    AgentNativeToolCheck,
    AgentNativeToolGate,
    AgentNativeToolSettlement,
    AgentNativeToolVerdict,
    AgentRequestError,
)

GATE_TOOLS = ("read", "grep", "find", "ls", "edit", "write", "bash", "powershell")
PLAN_STATUSES = ("pending", "in_progress", "completed")
MAX_PLAN_STEPS = 12
UNAVAILABLE = "This tool is not available to the task"


class GateBridge:
    """One attempt's view of the gate: check before a call, settle after it."""

    def __init__(self, host, task) -> None:
        self.host = host
        self.task = task
        self.native = set(GATE_TOOLS if task.native_tools is None else task.native_tools)
        self.plan_allowed = any(tool.name == PLAN_TOOL for tool in task.tools)
        self.open: dict[str, str] = {}
        """Allowed calls whose outcome is not reported yet: call id -> gate tool."""

    @staticmethod
    def call_id(native_id: object = None) -> str:
        text = str(native_id or "").strip()
        return text[:200] if text else "call-" + uuid.uuid4().hex

    def deny(self, call_id: str, reason: str) -> AgentNativeToolVerdict:
        return AgentNativeToolVerdict(call_id=call_id, allow=False, reason=reason)

    async def check(
        self, call_id: str, tool: str, arguments: dict, *,
        operation_id: str | None = None, more_checks: bool = False,
    ) -> AgentNativeToolVerdict:
        """The gate's verdict; allowed calls must be settled once they finish."""
        if tool not in GATE_TOOLS or tool not in self.native:
            return self.deny(call_id, UNAVAILABLE)
        if not self.task.tool_gate or not isinstance(self.host, AgentNativeToolGate):
            # Every profile that runs an installed agent sets the gate; without it, block.
            return self.deny(call_id, "The host cannot check this tool call")
        try:
            verdict = await self.host.check_native_tool(
                AgentNativeToolCheck(
                    call_id=call_id, tool_name=tool, arguments=arguments,
                    operation_id=operation_id or None, more_checks=more_checks,
                )
            )
        except AgentRequestError as exc:
            return self.deny(call_id, exc.error.message or "The tool call was not allowed")
        if verdict.allow:
            self.open[call_id] = tool
        return verdict

    async def check_batch(self, operation_id: str, checks: list[tuple[str, str, dict]]):
        """Check every part, allowing execution only after the last one.

        The program supplies one item ID. Each file still needs an independent
        check ID and settlement. Without an item ID, only group this one batch.
        """
        operation_id = operation_id or self.call_id()
        approved = []
        for index, (call_id, tool, arguments) in enumerate(checks):
            verdict = await self.check(
                call_id, tool, arguments, operation_id=operation_id,
                more_checks=index + 1 < len(checks),
            )
            if not verdict.allow:
                for previous, *_ in approved:
                    await self.settle(previous, is_error=True)
                return [], verdict.reason or UNAVAILABLE
            approved.append((call_id, tool, arguments, verdict))
        return approved, None

    async def confirm(self, agent: str, tool: str, target: str = "") -> bool:
        """A step the program's own settings want confirmed: the permission level decides.

        ``full`` lets it run, ``auto`` asks the permission-check model and ``manual``
        shows the user an option card. Anything that fails counts as no.
        """
        if not self.task.tool_gate or not isinstance(self.host, AgentNativeToolGate):
            return False
        arguments = {"agent": agent, "tool": str(tool)[:200], "target": str(target or "")[:2000]}
        try:
            verdict = await self.host.check_native_tool(
                AgentNativeToolCheck(call_id=self.call_id(), tool_name=EXTERNAL_STEP_TOOL, arguments=arguments)
            )
        except AgentRequestError:
            return False
        return verdict.allow

    async def settle(self, call_id: str, *, is_error: bool = False) -> None:
        tool = self.open.pop(call_id, None)
        if tool is None:
            return
        try:
            await self.host.settle_native_tool(
                AgentNativeToolSettlement(call_id=call_id, tool_name=tool, is_error=is_error)
            )
        except AgentRequestError:
            pass  # The host classifies open writes from the files when the task ends.

    async def plan(self, steps: Iterable[tuple[str, str]]) -> None:
        """Show the agent's own to-do list as the task's step list."""
        if not self.plan_allowed:
            return
        cleaned = []
        for title, status in steps:
            title = " ".join(str(title or "").split())[:120]
            if title:
                cleaned.append({"title": title, "status": status if status in PLAN_STATUSES else "pending"})
        if not cleaned:
            return
        try:
            await self.host.invoke_tool(
                AgentHostToolCall(
                    call_id="plan-" + uuid.uuid4().hex,
                    name=PLAN_TOOL,
                    arguments={"steps": cleaned[:MAX_PLAN_STEPS]},
                )
            )
        except AgentRequestError:
            pass  # The list is a courtesy; the task goes on without it.


__all__ = ["GATE_TOOLS", "GateBridge", "MAX_PLAN_STEPS", "PLAN_TOOL", "UNAVAILABLE"]
