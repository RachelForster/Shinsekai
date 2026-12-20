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
from ai.agent.backends.external.rpc import RpcError
from core.agent.ipc import fault

AUTO_MODEL = "default[]"
"""Cursor's "Auto" choice, the one every plan includes."""


class CursorAdapter(AcpAdapter):
    name = "Cursor"
    tools_type = CursorTools

    def __init__(self) -> None:
        super().__init__()
        self.gate = CursorGate()
        self.session = None

    async def environment(self, session) -> dict[str, str]:
        self.session = session
        needed = await self.gate.open(str(session.workspace))
        return cursor_environment(child_environment(needed))

    async def sign_in(self, channel, reply: dict) -> None:
        methods = reply.get("authMethods") if isinstance(reply.get("authMethods"), list) else []
        for method in methods[:1]:
            await channel.request("authenticate", {"methodId": method.get("id")}, timeout=START_TIMEOUT)

    async def resume(self, channel, saved: str, params: dict) -> object:
        reply = await channel.request("session/load", {"sessionId": saved, **params}, timeout=OPEN_TIMEOUT)
        channel.drop_queued()  # The conversation so far, told again.
        return reply

    async def opened(self, channel, session_id: str, reply: dict) -> None:
        if self.session.state.get("model") == AUTO_MODEL:
            await self._use_auto(channel, session_id)

    async def _use_auto(self, channel, session_id: str) -> bool:
        params = {"sessionId": session_id, "configId": "model", "value": AUTO_MODEL}
        try:
            await channel.request("session/set_config_option", params, timeout=30)
        except RpcError:
            return False
        return True

    def make_tools(self, *args):
        tools = super().make_tools(*args)
        self.gate.check = tools.check_step
        tools.scratch = str(self.gate.scratch)
        return tools

    async def another_try(self, channel, session_id: str) -> bool:
        if not self.tools.upgrade or not await self._use_auto(channel, session_id):
            return False
        self.tools.upgrade = False
        self.session.state["model"] = AUTO_MODEL
        self.session.save()
        return True

    def completion(self, events, stop: str):
        if self.tools.upgrade:
            error = fault("LIMIT_EXCEEDED", "Your Cursor plan does not allow this task right now").error
            return events.completion("failed", error=error, stop_reason=stop)
        return super().completion(events, stop)

    async def close(self) -> None:
        await super().close()
        await self.gate.close()


__all__ = ["CursorAdapter"]
