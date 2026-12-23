"""The role's drawing tool for a chat that can make pictures.

When the chat has a text-to-image service (drawing allowed when it started and
text-to-image set up), the role gets ``draw_picture``. A call puts a CG item for
the current turn on the stage's dialog queue, so the picture goes the way a CG
line always went (``CgMediaHandler``): the stage director writes the image prompt
from the description, the picture is made in the background and shown on the
stage, with the usual notices when it fails.
"""

from __future__ import annotations

from typing import Any

from ai.tools.drawing_tools import register_drawing_tool
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    SessionRuntimeCapabilityContext,
)
from config.specs import get_t2i_provider_spec
from core.messaging.dialog_tokens import CG
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)


def _sends_pictures_out(t2i_manager: Any) -> bool:
    """Whether this chat's pictures are made by an online service.

    Judged from the provider the chat's manager was really built with
    (``build_t2i_manager``), never from the saved setting: a launch argument can
    pick another one. Anything but a known local engine counts as online, so a
    call asks first.
    """
    spec = get_t2i_provider_spec(getattr(t2i_manager, "provider", None))
    return spec is None or spec.is_cloud


class DrawingSessionCapability(BaseSessionCapability):
    capability_id = "drawing"

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        llm_manager = getattr(context.startup, "llm_manager", None)
        tools = getattr(llm_manager, "tools_manager", None)
        if tools is None:
            return
        app_runtime = context.app_runtime
        turns = context.chat_turn_service
        t2i_manager = getattr(app_runtime, "t2i_manager", None)
        if t2i_manager is None or turns is None:
            register_drawing_tool(tools, None)
            return

        def draw(description: str) -> dict[str, Any]:
            queue = getattr(app_runtime, "dialog_queue", None)
            turn = turns.current_turn()
            if queue is None or getattr(app_runtime, "t2i_manager", None) is None:
                return {"ok": False, "error": "Drawing is not available in this chat."}
            queue.put(LLMDialogMessage(name=CG, text=description, turn_id=getattr(turn, "id", None)))
            logger.info("Picture requested by the role", extra={"event": "drawing.requested"})
            return {"ok": True, "status": "drawing", "note": "The picture appears on the stage when it is ready."}

        register_drawing_tool(tools, draw, cloud=_sends_pictures_out(t2i_manager))


__all__ = ["DrawingSessionCapability"]
