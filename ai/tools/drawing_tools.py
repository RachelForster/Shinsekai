"""The role's drawing tool: a picture from a description, shown on the stage.

Registered per chat by ``register_drawing_tool`` when the chat can make pictures
(text-to-image is set up and drawing is allowed for the chat), never through
``@tool``. With the stage director on, the role describes the picture, the
director writes the image prompt and the picture is made in the background. With
it off, the role writes the image prompt itself and the stage waits for the picture.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sdk.tool_effects import ToolEffects

DRAWING_TOOL_NAME = "draw_picture"
DRAWING_TOOL_GROUP = "default"
DESCRIPTION_LIMIT = 2000

# A cloud image service receives the description and may bill for it; a local one
# (ComfyUI) only puts a picture on the stage.
_PICTURES = "companion.pictures"
CLOUD_DRAWING_EFFECTS = ToolEffects.of("send", "cost", subject=_PICTURES)
LOCAL_DRAWING_EFFECTS = ToolEffects.of("state", subject=_PICTURES)

_WHEN_TO_DRAW = (
    "Draw a picture and show it to the user on the stage. Use it when the user asks you to draw, "
    "paint or show them a picture (of you, a place, anything), and now and then on your own when a "
    "moment is worth an illustration. "
)
_DIRECTED_DESCRIPTION = _WHEN_TO_DRAW + (
    "In `description`, say in one to three natural sentences what "
    "the picture shows: who is in it, what they are doing, where, and the mood; when you are in it, "
    "describe yourself as your character setting does (look, hair, clothes). Write no keyword lists "
    "or quality tags: the image prompt is written from your description. The picture takes a while "
    "and appears by itself; do not wait for it or call again for the same picture, just keep talking."
)
# ``CgUiHandler`` puts a picture whose prompt says "no person" on the background layer.
_PROMPT_DESCRIPTION = _WHEN_TO_DRAW + (
    "`description` goes to the image model exactly as you write it, so write the finished Stable "
    "Diffusion prompt there: English keywords separated by commas, starting with `highres, "
    "masterpiece, 8k, bestscores`, then how many people there are (such as `1girl`) and the name, "
    "hair, eyes, clothes, expression and action of each, then the scene; `looking at the viewer` is "
    "allowed. When you are in it, use the look your character setting gives and the clothes you wear "
    "now. For a picture without people, write `no person, pure scenery` right after the quality "
    "words, then the details of the place. Making the picture takes a while, and the lines you write "
    "after the call are shown only once it is done; do not call again for the same picture."
)

Draw = Callable[[str], dict[str, Any]]


def register_drawing_tool(
    tool_manager: Any, draw: Draw | None, *, cloud: bool = True, by_director: bool = False
) -> bool:
    """Offer ``draw_picture`` when the chat can draw; otherwise withdraw it.

    ``cloud``: the pictures come from a paid online service, so a call may ask first
    (see ``CLOUD_DRAWING_EFFECTS``); a local service only changes the stage.
    ``by_director``: the stage director writes the image prompt from the description;
    otherwise the description must be the prompt.
    """
    if draw is None:
        tool_manager.unregister_function(DRAWING_TOOL_NAME)
        return False

    def draw_picture(description: str) -> dict[str, Any]:
        text = " ".join(str(description or "").split())[:DESCRIPTION_LIMIT]
        if not text:
            return {"ok": False, "error": "Describe the picture first."}
        return draw(text)

    tool_manager.register_function(
        draw_picture,
        name=DRAWING_TOOL_NAME,
        description=_DIRECTED_DESCRIPTION if by_director else _PROMPT_DESCRIPTION,
        group=DRAWING_TOOL_GROUP,
        effects=CLOUD_DRAWING_EFFECTS if cloud else LOCAL_DRAWING_EFFECTS,
    )
    return True


__all__ = ["DRAWING_TOOL_GROUP", "DRAWING_TOOL_NAME", "register_drawing_tool"]
