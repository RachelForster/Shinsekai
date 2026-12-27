"""The small window's way to save one line to the long-term memory of the chats.

The chat has its own ``memory_remember`` (``ai.tools.memory_tools``). Here the character cannot
name whose memory it is, and the source decides whether the user asked for it.

No ``from __future__ import annotations``: ToolManager reads the parameter
annotations to build the tool schema.
"""

from collections.abc import Callable
from typing import Any

from sdk.tool_effects import ToolEffects

REMEMBER_TOOL = "memory_remember"
_REMEMBER_EFFECTS = ToolEffects.of("state", subject="companion.memory")

_REMEMBER = (
    "Save one fact or promise to your long-term memory, for every later chat. Only when the user "
    "explicitly asks you to remember it. content: one full sentence that still makes sense months "
    "later, with names and dates instead of 'I', 'this' or 'tomorrow'. about_user: true for a fact "
    "about the user, false for something between the user and you. slot_key: optional key for a fact "
    "that may change, such as 'profile:favorite_drink'; a new value replaces the old one. "
    "kind: 'profile', 'promise' or 'episodic'."
)


def register_remember_tool(tool_manager: Any, remember: Callable[..., dict[str, Any]] | None) -> bool:
    """Offer the tool while there is a memory to write to; without one it is withdrawn."""
    if remember is None:
        tool_manager.unregister_function(REMEMBER_TOOL)
        return False

    def memory_remember(
        content: str, about_user: bool = True, slot_key: str = "", kind: str = "episodic"
    ) -> dict[str, Any]:
        return remember(content, about_user=about_user, slot_key=slot_key, kind=kind)

    tool_manager.register_function(
        memory_remember,
        name=REMEMBER_TOOL,
        description=_REMEMBER,
        group="default",  # always offered, no tool search needed
        effects=_REMEMBER_EFFECTS,
    )
    return True


__all__ = ["REMEMBER_TOOL", "register_remember_tool"]
