"""The role's draw_picture tool: offered when the chat can draw, and the picture goes the CG way."""

from __future__ import annotations

from contextlib import nullcontext
import json
import queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.t2i.t2i_manager import T2IManager
from ai.tools.drawing_tools import DRAWING_TOOL_NAME
from ai.tools.tool_manager import ToolManager
from application.chat.capabilities.drawing import DrawingSessionCapability
from application.chat.dialog_media.director_mode import DirectorMode
from application.chat.presentation.handlers.cg_media import CgMediaHandler
from application.chat.presentation.handlers.presentation import CgUiHandler
from application.chat.runtime.provider_factories import build_t2i_manager
from application.runtime.check_tool_permission import check_chat_tool_permission
from test.unit.application.chat.test_cg_media import _director, _Llm, _switch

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


PORTRAIT = (
    "highres, masterpiece, 8k, bestscores, 1girl, nanami chiaki, (short pink hair:1.2), pink eyes, "
    "hoodie, gentle smile, holding a game console, classroom, looking at the viewer"
)
SCENERY = "highres, masterpiece, 8k, bestscores, no person, pure scenery, harbour at night, fireworks"


def _drawing_chat(runtime, *, director):
    """The tool in a chat started with the director on or off; the switch was turned the other way since."""
    runtime.director_mode = DirectorMode(enabled=director)
    _switch(runtime, not director)
    runtime.t2i_manager = MagicMock(provider="comfyui")
    runtime.t2i_manager.t2i.return_value = "picture.png"
    tools = ToolManager()
    context = _context(tools)
    context.app_runtime = runtime
    DrawingSessionCapability().configure_session_runtime(context)
    return tools


def _description(tools):
    (definition,) = [d for d in tools.get_definitions("default") if d["function"]["name"] == DRAWING_TOOL_NAME]
    return definition["function"]["description"]


def _draw(tools, text):
    return json.loads(tools.execute(DRAWING_TOOL_NAME, json.dumps({"description": text})))


def test_with_the_director_off_the_role_is_asked_for_the_finished_image_prompt(mock_app_runtime):
    asked = _description(_drawing_chat(mock_app_runtime, director=False))

    assert "Stable Diffusion prompt" in asked and "English" in asked
    assert "`highres, masterpiece, 8k, bestscores`" in asked
    assert "hair, eyes, clothes" in asked
    assert "`no person, pure scenery`" in asked
    assert "natural sentences" not in asked and "Write no keyword lists" not in asked


def test_with_the_director_on_the_role_is_asked_for_a_description(mock_app_runtime):
    asked = _description(_drawing_chat(mock_app_runtime, director=True))

    assert "natural sentences" in asked and "Write no keyword lists" in asked
    assert "Stable Diffusion" not in asked and "no person" not in asked


@pytest.mark.parametrize(
    ("prompt", "layer"), [(PORTRAIT, "post_cg"), (SCENERY, "post_background")], ids=["portrait", "scenery"]
)
def test_with_the_director_off_the_prompt_is_drawn_unchanged_on_its_layer(mock_app_runtime, prompt, layer):
    tools = _drawing_chat(mock_app_runtime, director=False)
    director = _director(_Llm('{"prompt": "never asked"}'))

    result = _draw(tools, prompt.replace(", ", ",\n", 3))
    CgMediaHandler(director).handle(mock_app_runtime.dialog_queue.get_nowait())

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(prompt=prompt, prompt_processor=None)
    director.factory.assert_not_called()
    # The handler waited for the picture, and both the tool and its result say so.
    shown = mock_app_runtime.presentation_queue.get_nowait()
    assert "shown only once it is done" in _description(tools)
    assert "shown after it" in result["note"]

    CgUiHandler().handle(shown)
    stage = mock_app_runtime.ui_update_manager
    for name in ("post_cg", "post_background"):
        assert getattr(stage, name).call_args_list == ([(("picture.png",),)] if name == layer else [])


def test_with_the_director_on_the_description_is_rewritten_in_the_background(mock_app_runtime):
    tools = _drawing_chat(mock_app_runtime, director=True)
    handler = CgMediaHandler(_director(_Llm(json.dumps({"prompt": PORTRAIT}))))

    result = _draw(tools, "I am sitting in the classroom with my game console.")
    handler.handle(mock_app_runtime.dialog_queue.get_nowait())

    assert handler.wait_idle(5)
    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(prompt=PORTRAIT, prompt_processor=None)
    assert "just keep talking" in _description(tools)
    assert "when it is ready" in result["note"]
