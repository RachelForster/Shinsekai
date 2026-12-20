"""Antigravity (``agy``) as a task executor, through its Agent Client Protocol server.

The session is kept in ``default`` mode, so Antigravity asks before edits and
commands and each ask goes through the host gate. The task policy is appended to
Antigravity's own system prompt with ``_meta.antigravity.systemPrompt.append``,
and a follow-up task resumes the saved ACP session.
"""

from __future__ import annotations

import asyncio
import logging

from ai.agent.backends.external.acp import AcpAdapter
from ai.agent.backends.external.acp_tools import AcpTools
from ai.agent.backends.external.rpc import RpcError

SAFE_MODES = ("default", "plan")


async def reset_mode(channel, session_id: str) -> None:
    """Back to ``default`` so edits and commands ask; a failure is logged, not fatal."""
    try:
        await channel.request("session/set_mode", {"sessionId": session_id, "modeId": "default"}, timeout=30)
    except (RpcError, asyncio.TimeoutError) as exc:
        logging.getLogger(__name__).warning("Antigravity kept its own mode: %s", getattr(exc, "message", exc))


class AntigravityTools(AcpTools):
    async def mode_changed(self, mode: str) -> None:
        if mode not in SAFE_MODES:
            # Edits and commands should keep asking; put the session back.
            await reset_mode(self.channel, self.session_id)


class AntigravityAdapter(AcpAdapter):
    name = "Antigravity"
    client_capabilities = {**AcpAdapter.client_capabilities, "elicitation": {"form": {}}}
    """``elicitation.form`` lets Antigravity ask questions as forms instead of in its answer."""
    tools_type = AntigravityTools

    def open_params(self, session) -> dict:
        return {
            **super().open_params(session),
            "_meta": {"antigravity": {"systemPrompt": {"append": session.policy}}},
        }

    def prompt(self, session, text: str) -> str:
        return text  # The policy is in the system prompt.

    async def opened(self, channel, session_id: str, reply: dict) -> None:
        modes = reply.get("modes") if isinstance(reply.get("modes"), dict) else {}
        if modes.get("currentModeId", "default") != "default":
            await reset_mode(channel, session_id)


__all__ = ["AntigravityAdapter", "AntigravityTools", "reset_mode"]
