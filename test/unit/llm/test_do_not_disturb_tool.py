from types import SimpleNamespace

import pytest

from ai.tools.chat_ui_tools import DO_NOT_DISTURB_MAX_MINUTES, _tool_set_do_not_disturb
from application.runtime.context import set_app_runtime
from core.chat_history.models import PERCEPTION_SOURCE
from core.messaging.chat_turn_service import ChatTurnService
from sdk.host.llm_runtime import NullLLMHostRuntime, get_llm_host_runtime, set_llm_host_runtime
from sdk.tool_registry import registered_tool_entries


class _Clock:
    now = 1_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def service():
    clock = _Clock()
    turn_service = ChatTurnService(clock=clock)
    set_app_runtime(SimpleNamespace(chat_turn_service=turn_service))
    yield turn_service, clock
    set_app_runtime(None)


def test_tool_is_a_low_risk_default_tool() -> None:
    entries = {name: (group, risk) for _fn, name, _desc, group, risk in registered_tool_entries()}

    assert entries["set_do_not_disturb"] == ("default", "low")


def test_do_not_disturb_holds_back_chatter_for_the_given_minutes(service) -> None:
    turn_service, clock = service

    assert _tool_set_do_not_disturb(30) == {"ok": True, "active": True, "minutesRemaining": 30}
    assert turn_service.schedule_turn("look", source=PERCEPTION_SOURCE) is False

    clock.now += 30 * 60
    assert turn_service.quiet_remaining() == 0.0
    assert turn_service.schedule_turn("look", source=PERCEPTION_SOURCE) is True


def test_zero_minutes_turns_it_off_and_long_spans_are_capped(service) -> None:
    turn_service, _clock = service

    assert _tool_set_do_not_disturb(10_000)["minutesRemaining"] == DO_NOT_DISTURB_MAX_MINUTES == 480
    assert _tool_set_do_not_disturb("0") == {"ok": True, "active": False, "minutesRemaining": 0}
    assert turn_service.quiet_remaining() == 0.0


@pytest.mark.parametrize("minutes", [-5, "soon", None])
def test_invalid_minutes_change_nothing(service, minutes) -> None:
    turn_service, _clock = service

    result = _tool_set_do_not_disturb(minutes)

    assert result["ok"] is False
    assert turn_service.quiet_remaining() == 0.0


def test_without_a_chat_runtime_the_tool_reports_it_is_unavailable() -> None:
    set_app_runtime(None)
    assert _tool_set_do_not_disturb(10) == {"ok": False, "error": "chat runtime is not ready"}

    previous = get_llm_host_runtime()
    try:
        set_llm_host_runtime(NullLLMHostRuntime())
        assert _tool_set_do_not_disturb(10) == {"ok": False, "error": "chat runtime is not ready"}
        set_llm_host_runtime(SimpleNamespace())
        assert _tool_set_do_not_disturb(10)["error"] == "do-not-disturb is not available"
    finally:
        set_llm_host_runtime(previous)


def test_minutes_is_offered_to_the_model_as_an_integer() -> None:
    from ai.tools.tool_manager import ToolManager

    manager = ToolManager()
    manager.register_function(_tool_set_do_not_disturb, name="set_do_not_disturb", group="default")

    (parameters,) = [
        definition["function"]["parameters"]
        for definition in manager.get_definitions("default")
        if definition["function"]["name"] == "set_do_not_disturb"
    ]
    assert parameters["properties"]["minutes"]["type"] == "integer"
    assert parameters["required"] == ["minutes"]
