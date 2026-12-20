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
from config.providers.t2i import is_cloud_t2i_provider
from core.messaging.dialog_tokens import CG
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)


def _provider(config: Any) -> str:
    api_config = getattr(getattr(config, "config", None), "api_config", None)
    return str(getattr(api_config, "t2i_provider", "") or "comfyui").strip()


class DrawingSessionCapability(BaseSessionCapability):
    capability_id = "drawing"

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        llm_manager = getattr(context.startup, "llm_manager", None)
        tools = getattr(llm_manager, "tools_manager", None)
        if tools is None:
            return
        app_runtime = context.app_runtime
        turns = context.chat_turn_service
        if getattr(app_runtime, "t2i_manager", None) is None or turns is None:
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

        register_drawing_tool(tools, draw, cloud=is_cloud_t2i_provider(_provider(context.config)))


__all__ = ["DrawingSessionCapability"]
