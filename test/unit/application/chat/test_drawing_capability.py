"""The role's draw_picture tool: offered when the chat can draw, and the picture goes the CG way."""

from __future__ import annotations

import json
import queue
from types import SimpleNamespace

import pytest

from ai.tools.drawing_tools import DRAWING_TOOL_NAME
from ai.tools.tool_manager import ToolManager
from application.chat.capabilities.drawing import DrawingSessionCapability


@pytest.fixture(autouse=True)
def _withdraw_the_tool():
    yield
    ToolManager().unregister_function(DRAWING_TOOL_NAME)  # The manager is shared.


def _context(tools, *, t2i=object(), provider="gemini", turn_id=7):
    runtime = SimpleNamespace(t2i_manager=t2i, dialog_queue=queue.Queue())
    config = SimpleNamespace(config=SimpleNamespace(api_config=SimpleNamespace(t2i_provider=provider)))
    turns = SimpleNamespace(current_turn=lambda: SimpleNamespace(id=turn_id))
    return SimpleNamespace(
        startup=SimpleNamespace(llm_manager=SimpleNamespace(tools_manager=tools)),
        app_runtime=runtime,
        chat_turn_service=turns,
        config=config,
    )


def test_a_drawing_goes_to_the_stage_as_a_cg_item_of_the_turn():
    tools = ToolManager()
    context = _context(tools)
    DrawingSessionCapability().configure_session_runtime(context)

    result = json.loads(tools.execute(DRAWING_TOOL_NAME, json.dumps({"description": "  我坐在\n草地上  "})))

    assert result["ok"] is True
    item = context.app_runtime.dialog_queue.get_nowait()
    assert (item.name, item.text, item.turn_id) == ("CG", "我坐在 草地上", 7)


def test_an_empty_description_draws_nothing():
    tools = ToolManager()
    context = _context(tools)
    DrawingSessionCapability().configure_session_runtime(context)

    result = json.loads(tools.execute(DRAWING_TOOL_NAME, json.dumps({"description": " "})))

    assert result["ok"] is False
    assert context.app_runtime.dialog_queue.empty()


def test_without_text_to_image_the_tool_is_not_offered():
    tools = ToolManager()
    DrawingSessionCapability().configure_session_runtime(_context(tools))
    DrawingSessionCapability().configure_session_runtime(_context(tools, t2i=None))

    assert tools.get_tool_effects(DRAWING_TOOL_NAME) is None


def test_a_cloud_service_may_bill_so_a_call_can_ask_and_a_local_one_does_not():
    tools = ToolManager()
    DrawingSessionCapability().configure_session_runtime(_context(tools, provider="gemini"))
    assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == {"send", "cost"}

    DrawingSessionCapability().configure_session_runtime(_context(tools, provider="comfyui"))
    assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == {"state"}
