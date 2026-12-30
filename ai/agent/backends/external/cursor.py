"""Cursor (``cursor-agent``) as a task executor, through its Agent Client Protocol server.

Cursor signs in with the login it already has. Every step waits for the host gate
in Cursor's hook (``cursor_gate``, ``cursor_tools``). A follow-up task loads the
saved conversation again; Cursor then repeats its history, which is dropped.
"""

from __future__ import annotations

from ai.agent.backends.external.acp import OPEN_TIMEOUT, START_TIMEOUT, AcpAdapter
from ai.agent.backends.external.cursor_gate import CursorGate, cursor_environment
from ai.agent.backends.external.cursor_tools import CursorTools
from ai.agent.backends.external.process import child_environment
from ai.agent.backends.external.model_options import cli_args
from ai.agent.backends.external.rpc import RpcError
from core.agent.executor_quota import quota_fault
from core.agent.ipc import fault
from sdk.agent import AgentRequestError


class CursorAdapter(AcpAdapter):
    name = "Cursor"
    tools_type = CursorTools

    def __init__(self) -> None:
        super().__init__()
        self.gate = CursorGate()
        self.session = None

    async def environment(self, session) -> dict[str, str]:
        self.session = session
        self.arguments = (*cli_args(session.config, cursor=True), "acp")
        needed = await self.gate.open(str(session.workspace))
        return cursor_environment(child_environment(needed))

    async def sign_in(self, channel, reply: dict) -> None:
        methods = reply.get("authMethods") if isinstance(reply.get("authMethods"), list) else []
        for method in methods[:1]:
            await channel.request("authenticate", {"methodId": method.get("id")}, timeout=START_TIMEOUT)

    async def _open(self, channel, session) -> str:
        try:
            return await super()._open(channel, session)
        except AgentRequestError as exc:
            cause = exc.__cause__
            if isinstance(cause, RpcError) and "workspace trust required" in (cause.message or "").casefold():
                raise fault(
                    "TOOL_DENIED", "Open this folder in Cursor and review workspace trust before running the task",
                    details={"reason": "workspace_trust", "executor": "cursor"},
                ) from exc
            raise

    async def resume(self, channel, saved: str, params: dict) -> object:
        reply = await channel.request("session/load", {"sessionId": saved, **params}, timeout=OPEN_TIMEOUT)
        channel.drop_queued()  # The conversation so far, told again.
        return reply

    def make_tools(self, *args):
        tools = super().make_tools(*args)
        self.gate.check = tools.check_step
        tools.scratch = str(self.gate.scratch)
        return tools

    def completion(self, events, stop: str):
        if self.tools.upgrade:
            error = quota_fault("Your Cursor plan does not allow this task right now").error
            return events.completion("failed", error=error, stop_reason=stop)
        return super().completion(events, stop)

    async def close(self) -> None:
        await super().close()
        await self.gate.close()


__all__ = ["CursorAdapter", "cursor_environment"]
