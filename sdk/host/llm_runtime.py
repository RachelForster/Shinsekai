"""Host callbacks exposed to LLM capabilities without importing application code."""

from __future__ import annotations

from typing import Protocol

from sdk.agent import AgentRequester, NullAgentRequester


class LLMHostRuntime(Protocol):
    """Application services that the LLM layer may request through injection."""

    def notify_tool_call(self, tool_name: str) -> None: ...

    def confirm_risky_tool(
        self,
        tool_name: str,
        risk: str,
        args_text: str,
    ) -> bool: ...

    def check_tool_permission(self, tool_name: str, args_text: str) -> str:
        """``allow``, ``confirm`` (ask the user first) or ``deny`` for one tool call."""
        ...

    def post_context_token_estimate(self, estimate: dict[str, int]) -> None: ...

    def notify_tool_ready(self, group: str, message: str) -> None: ...

    def set_user_display_name(self, display_name: str) -> str | None: ...

    def manage_reminders(self, request: dict[str, str]) -> dict[str, object]: ...

    def set_do_not_disturb(self, minutes: int) -> dict[str, object]:
        """Hold back unprompted remarks for ``minutes`` (0 ends it); replies are unaffected."""
        ...

    def get_agent_requester(self) -> AgentRequester:
        """Return a chat-bound delegation port, not the complete task API."""
        ...


class NullLLMHostRuntime:
    """Safe defaults for tests, tools, and non-host LLM consumers."""

    def __init__(self, *, agent_requester: AgentRequester | None = None) -> None:
        self._agent_requester = (
            agent_requester if agent_requester is not None else NullAgentRequester()
        )

    def notify_tool_call(self, tool_name: str) -> None:
        del tool_name

    def confirm_risky_tool(
        self,
        tool_name: str,
        risk: str,
        args_text: str,
    ) -> bool:
        del tool_name, args_text
        return str(risk or "").casefold() != "high"

    def check_tool_permission(self, tool_name: str, args_text: str) -> str:
        del tool_name, args_text
        return "allow"

    def post_context_token_estimate(self, estimate: dict[str, int]) -> None:
        del estimate

    def notify_tool_ready(self, group: str, message: str) -> None:
        del group, message

    def set_user_display_name(self, display_name: str) -> str | None:
        del display_name
        return "chat runtime is not ready"

    def manage_reminders(self, request: dict[str, str]) -> dict[str, object]:
        del request
        return {"ok": False, "error": "reminder host is not available"}

    def set_do_not_disturb(self, minutes: int) -> dict[str, object]:
        del minutes
        return {"ok": False, "error": "chat runtime is not ready"}

    def get_agent_requester(self) -> AgentRequester:
        return self._agent_requester


_runtime: LLMHostRuntime = NullLLMHostRuntime()


def set_llm_host_runtime(runtime: LLMHostRuntime | None) -> None:
    """Install the host adapter; ``None`` restores safe standalone behavior."""

    global _runtime
    _runtime = runtime or NullLLMHostRuntime()


def get_llm_host_runtime() -> LLMHostRuntime:
    return _runtime


def reset_llm_host_runtime() -> None:
    set_llm_host_runtime(None)
