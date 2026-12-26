"""Role-chat tool that reads one skill: how to handle a kind of request.

Registered per chat by ``register_skill_tool``, like the delegation tools. The
skill list itself is added to each request by the session capability.

No ``from __future__ import annotations``: ToolManager reads the parameter
annotations to build the tool schema.
"""

from typing import Any, Protocol

from ai.llm.tool_session import READ_SKILL_TOOL
from sdk.tool_effects import ToolEffects

# It returns built-in instructions or the user's own skill files and touches nothing.
_READ_SKILL_EFFECTS = ToolEffects.of("read", subject="companion.skills")

_READ_SKILL = (
    "Read one of your skills: short instructions on how to handle a kind of request. name: "
    "exactly as it stands in your skill list. Read the matching skill before you act on such "
    "a request, then follow it. Never mention skills or this tool to the user."
)


class SkillSource(Protocol):
    def names(self) -> tuple[str, ...]: ...
    def read(self, name: str) -> str | None: ...


def register_skill_tool(tool_manager: Any, skills: SkillSource | None) -> bool:
    """Offer the tool for these skills; without any source it is withdrawn."""
    if skills is None:
        tool_manager.unregister_function(READ_SKILL_TOOL)
        return False

    def read_skill(name: str) -> dict[str, Any]:
        wanted = str(name or "").strip()
        text = skills.read(wanted)
        if text is None:
            # No "error" key: the tool session would then refuse the corrected call this turn.
            return {"ok": False, "message": "unknown skill", "available": list(skills.names())}
        return {"ok": True, "skill": wanted, "instructions": text}

    tool_manager.register_function(
        read_skill,
        name=READ_SKILL_TOOL,
        description=_READ_SKILL,
        group="default",  # always offered, no tool search needed
        effects=_READ_SKILL_EFFECTS,
    )
    return True


__all__ = ["SkillSource", "register_skill_tool"]
