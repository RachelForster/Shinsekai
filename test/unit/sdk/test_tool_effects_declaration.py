"""``@tool(effects=...)`` keeps a tool's effects with the tool, without changing its registry entry."""

from __future__ import annotations

import pytest

import sdk
from sdk import tool_registry
from sdk.tool_effects import OperationEffects, ToolEffects
from sdk.tool_registry import get_declared_tool_effects, registered_tool_entries, tool


@pytest.fixture(autouse=True)
def empty_registry(monkeypatch):
    monkeypatch.setattr(tool_registry, "_Entries", [])


def test_effects_are_kept_on_the_function_and_entries_stay_five_items():
    effects = ToolEffects.of("send", subject="plugin:demo")

    @tool(name="post", group="demo", risk="medium", effects=effects)
    def post(text: str) -> str:
        return text

    assert get_declared_tool_effects(post) is effects
    assert registered_tool_entries() == ((post, "post", None, "demo", "medium"),)


def test_a_tool_without_effects_declares_none():
    @tool
    def plain() -> str:
        return ""

    @tool(group="demo")
    def grouped() -> str:
        return ""

    assert get_declared_tool_effects(plain) is None
    assert get_declared_tool_effects(grouped) is None
    assert get_declared_tool_effects(lambda: None) is None


def test_effects_may_depend_on_an_argument():
    per_action = OperationEffects("action", {"list": ToolEffects.of("read")}, otherwise=ToolEffects.of("write"))

    @tool(effects=per_action)
    def manage(action: str) -> str:
        return action

    assert get_declared_tool_effects(manage) is per_action


def test_anything_else_is_refused_when_the_tool_is_declared():
    with pytest.raises(TypeError):
        tool(effects="read")
    assert registered_tool_entries() == ()


def test_the_effect_types_are_part_of_the_public_sdk():
    assert sdk.ToolEffects is ToolEffects
    assert sdk.OperationEffects is OperationEffects
    assert sdk.get_declared_tool_effects is get_declared_tool_effects
