"""Chat presentation command tools.

No ``from __future__ import annotations`` here: ToolManager reads the real
parameter annotations to give ``minutes`` an integer schema.
"""

from typing import Any

from core.chat_history.text import sanitize_user_display_name
from sdk.host.llm_runtime import get_llm_host_runtime
from sdk.tool_effects import ToolEffects
from sdk.tool_registry import tool


@tool(
    name="set_user_display_name",
    group="default",
    description=(
        "Set the human user's visible nameplate in the chat UI. "
        "Call this only when the user or scenario explicitly gives the name/call-sign to use, "
        "and call it before the first visible dialog line. Parameter name is the exact display name."
    ),
    effects=ToolEffects.of("state", subject="companion.nameplate"),
)
def _tool_set_user_display_name(name: str) -> dict[str, Any]:
    display_name = sanitize_user_display_name(name)
    if not display_name:
        return {
            "ok": False,
            "error": "display name is empty, unsafe, too long, or equivalent to the default name",
        }

    error = get_llm_host_runtime().set_user_display_name(display_name)
    if error is not None:
        return {
            "ok": False,
            "error": error,
            "userDisplayName": display_name,
        }

    return {"ok": True, "userDisplayName": display_name}


DO_NOT_DISTURB_MAX_MINUTES = 480


@tool(
    name="set_do_not_disturb",
    group="default",
    risk="low",
    description=(
        "Turn do-not-disturb on or off for your own unprompted remarks. While it is on you do not "
        "start talking by yourself (no comments on the screen, no proactive check-ins); your replies "
        "to the user and reports on tasks they gave you still come through. Call it when the user asks "
        "for quiet or not to be disturbed, e.g. while focusing, sleeping or in a meeting. "
        "minutes: how long, 1 to 480; 0 turns it off. Calling it again replaces the earlier time."
    ),
    effects=ToolEffects.of("state", subject="companion.do_not_disturb"),
)
def _tool_set_do_not_disturb(minutes: int) -> dict[str, Any]:
    try:
        value = int(minutes)
    except (TypeError, ValueError):
        value = -1
    if value < 0:
        return {"ok": False, "error": "minutes must be a whole number from 0 to 480"}
    value = min(value, DO_NOT_DISTURB_MAX_MINUTES)
    setter = getattr(get_llm_host_runtime(), "set_do_not_disturb", None)
    if not callable(setter):
        return {"ok": False, "error": "do-not-disturb is not available"}
    return setter(value)
