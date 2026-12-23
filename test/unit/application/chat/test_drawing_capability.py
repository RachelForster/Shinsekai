"""The role's draw_picture tool: offered when the chat can draw, and the picture goes the CG way."""

from __future__ import annotations

from contextlib import nullcontext
import json
import queue
from types import SimpleNamespace

import pytest

from ai.t2i.t2i_manager import T2IManager
from ai.tools.drawing_tools import DRAWING_TOOL_NAME
from ai.tools.tool_manager import ToolManager
from application.chat.capabilities.drawing import DrawingSessionCapability
from application.chat.runtime.provider_factories import build_t2i_manager
from application.runtime.check_tool_permission import check_chat_tool_permission

_IN_USE = object()
CLOUD = {"send", "cost"}
LOCAL = {"state"}


@pytest.fixture(autouse=True)
def _withdraw_the_tool():
    yield
    ToolManager().unregister_function(DRAWING_TOOL_NAME)  # The manager is shared.


def _context(tools, *, t2i=_IN_USE, provider="gemini", saved_provider=None, turn_id=7):
    """A chat whose T2I manager uses ``provider``; the saved setting is the same unless given."""
    if t2i is _IN_USE:
        t2i = SimpleNamespace(provider=provider)
    saved = provider if saved_provider is None else saved_provider
    runtime = SimpleNamespace(t2i_manager=t2i, dialog_queue=queue.Queue())
    config = SimpleNamespace(config=SimpleNamespace(api_config=SimpleNamespace(t2i_provider=saved)))
    turns = SimpleNamespace(current_turn=lambda: SimpleNamespace(id=turn_id))
    return SimpleNamespace(
        startup=SimpleNamespace(llm_manager=SimpleNamespace(tools_manager=tools)),
        app_runtime=runtime,
        chat_turn_service=turns,
        config=config,
    )


def _verdict(tools):
    return check_chat_tool_permission(
        DRAWING_TOOL_NAME, json.dumps({"description": "a field"}), authorized_dirs=(), tools=tools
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


def test_the_service_in_use_decides_not_the_saved_setting():
    tools = ToolManager()
    DrawingSessionCapability().configure_session_runtime(_context(tools, provider="gemini", saved_provider="comfyui"))
    assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == CLOUD
    assert _verdict(tools) == "confirm"

    DrawingSessionCapability().configure_session_runtime(_context(tools, provider="comfyui", saved_provider="gemini"))
    assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == LOCAL
    assert _verdict(tools) == "allow"


@pytest.mark.parametrize(
    "manager",
    [
        object(),  # Built by something that did not say which service it uses.
        SimpleNamespace(provider=""),
        SimpleNamespace(provider=None),
        SimpleNamespace(provider="a-plugin-image-service"),  # Not a built-in service.
    ],
)
def test_a_service_not_known_to_be_local_asks_first(manager):
    tools = ToolManager()
    DrawingSessionCapability().configure_session_runtime(_context(tools, t2i=manager, saved_provider="comfyui"))

    assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == CLOUD
    assert _verdict(tools) == "confirm"


class _SavedSettings:
    """The saved settings chat startup reads for text-to-image."""

    def __init__(self, provider):
        self.config = SimpleNamespace(
            api_config=SimpleNamespace(
                t2i_provider=provider,
                t2i_work_path="",
                t2i_api_url="",
                t2i_default_workflow_path="",
                t2i_prompt_node_id="",
                t2i_output_node_id="",
            )
        )

    def merged_t2i_factory_kwargs(self, _adapter_name, values):
        return {**values, "api_key": "test-key"}


class _AdapterFactory:
    @staticmethod
    def create_adapter(adapter_name, **_kwargs):
        return SimpleNamespace(made_for=adapter_name)


def _manager_of_a_chat(*, launch, saved):
    """The T2I manager as chat startup builds it; only the adapters are stand-ins."""
    return build_t2i_manager(
        SimpleNamespace(t2i=launch),
        _SavedSettings(saved),
        SimpleNamespace(report=lambda **_kwargs: None),
        SimpleNamespace(T2IAdapterFactory=_AdapterFactory, T2IManager=T2IManager),
        phase=lambda _name: nullcontext(),
    )


@pytest.mark.parametrize(
    ("launch", "saved", "uses", "kinds"),
    [
        ("gemini", "comfyui", "gemini", CLOUD),  # The launch argument names the service.
        ("Gemini", "comfyui", "Gemini", CLOUD),
        ("stable diffusion", "gemini", "stable diffusion", LOCAL),
        ("ComfyUI", "gemini", "gemini", CLOUD),  # "ComfyUI", the default: the saved service.
        ("ComfyUI", "comfyui", "comfyui", LOCAL),
        ("ComfyUI", "", "comfyui", LOCAL),  # Nothing saved: ComfyUI.
        ("a-plugin-image-service", "comfyui", "a-plugin-image-service", CLOUD),
    ],
)
def test_the_tool_declares_the_service_the_chat_was_started_with(launch, saved, uses, kinds, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # The manager keeps its picture cache under the working folder.
    manager = _manager_of_a_chat(launch=launch, saved=saved)
    try:
        tools = ToolManager()
        DrawingSessionCapability().configure_session_runtime(_context(tools, t2i=manager, saved_provider=saved))

        assert manager.t2i_adapter.made_for == uses
        assert tools.get_tool_effects(DRAWING_TOOL_NAME).kinds == kinds
        assert _verdict(tools) == ("allow" if kinds == LOCAL else "confirm")
    finally:
        manager.shutdown()


def test_a_chat_started_without_text_to_image_gets_no_tool():
    tools = ToolManager()
    DrawingSessionCapability().configure_session_runtime(_context(tools))
    manager = _manager_of_a_chat(launch="", saved="gemini")
    DrawingSessionCapability().configure_session_runtime(_context(tools, t2i=manager, saved_provider="gemini"))

    assert manager is None
    assert tools.get_tool_effects(DRAWING_TOOL_NAME) is None
