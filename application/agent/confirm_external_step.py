"""A step an installed coding agent's own settings want confirmed, decided like any other.

The installed agents (Claude Code, Codex...) keep their own permission settings for tools
the host does not check itself (MCP tools, web access, skills...). When such a
setting wants the user to confirm a step, the adapter brings it here: the user's
permission level decides as for a command, so ``full`` runs it, ``auto`` lets the
permission-check model judge and ``manual`` asks on an option card.
"""

from __future__ import annotations

from sdk.agent import AgentNativeToolCheck, AgentNativeToolVerdict, AgentTask

from application.agent.apply_approval_level import approval_step


def _text(value: object, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


class AgentExternalStepChecks:
    """``external_step`` checks of ``AgentService`` (mixed into the native tool checks)."""

    def _check_external_step(self, task: AgentTask, check: AgentNativeToolCheck, deny) -> AgentNativeToolVerdict:
        agent = _text(check.arguments.get("agent"), 60) or "agent"
        tool = _text(check.arguments.get("tool"), 200) or "tool"
        target = str(check.arguments.get("target") or "")[:2000]
        step = approval_step(task, {"agent": agent, "tool": tool, "target": target})
        if self.approvals.covers(step) or self._confirm_with_user(
            task.task_id,
            "agent.confirm.externalStep",
            {"agent": agent, "tool": tool, "target": target},
            f"Allow {agent} to use {tool}?\n{target}",
        ):
            return AgentNativeToolVerdict(call_id=check.call_id, allow=True)
        return deny("The user did not allow this step")


__all__ = ["AgentExternalStepChecks"]
