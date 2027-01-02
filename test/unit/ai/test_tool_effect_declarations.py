"""Every built-in tool declares its effects on its own ``@tool``, and the role chat's everyday tools never ask."""

from __future__ import annotations

import pytest

import ai.llm.template.integrations.tools  # noqa: F401  (imports every built-in tool module)
from ai.tools.file_tools import FILE_MANAGE_TOOL_GROUP, FILE_MANAGE_TOOL_NAMES
from ai.tools.tool_manager import BUILTIN_TOOL_MODULE_PREFIX, ToolManager
from core.agent.permissions.tool_effects import decide_tool_call, may_need_confirmation
from sdk import tool_registry
from sdk.tool_effects import OperationEffects, ToolEffects
from sdk.tool_registry import get_declared_tool_effects, iter_registered_tools, tool


def builtin_entries():
    return [
        entry
        for entry in iter_registered_tools()
        if entry[0].__module__.startswith(BUILTIN_TOOL_MODULE_PREFIX)
    ]


@pytest.fixture
def tools(monkeypatch):
    monkeypatch.setattr(ToolManager, "_instance", None)
    manager = ToolManager()
    for fn, name, description, group, risk in builtin_entries():
        manager.register_function(fn, name=name, description=description, group=group, risk=risk)
    return manager


def verdict(effects):
    decision = decide_tool_call(effects)
    return decision.verdict, decision.reason


def test_every_builtin_tool_declares_its_effects_on_its_decorator():
    entries = builtin_entries()
    assert entries
    missing = [name or fn.__name__ for fn, name, *_ in entries if get_declared_tool_effects(fn) is None]
    assert missing == []


def test_the_decorator_shows_the_risk_the_host_uses(tools):
    for fn, name, _description, _group, risk in builtin_entries():
        assert tools.get_tool_risk(name or fn.__name__) == risk, name or fn.__name__


def test_role_chat_builtin_tools_run_without_asking(tools):
    for fn, name, *_ in builtin_entries():
        tool_name = name or fn.__name__
        if tool_name in FILE_MANAGE_TOOL_NAMES:
            continue
        assert not may_need_confirmation(get_declared_tool_effects(fn)), tool_name
        assert tools.get_tool_risk(tool_name) == "low", tool_name


def test_tools_that_change_files_would_ask_and_never_fail_open(tools):
    assert FILE_MANAGE_TOOL_NAMES
    in_group = {name or fn.__name__ for fn, name, _d, group, _r in builtin_entries() if group == FILE_MANAGE_TOOL_GROUP}
    assert FILE_MANAGE_TOOL_NAMES == in_group
    for name in FILE_MANAGE_TOOL_NAMES:
        assert decide_tool_call(tools.get_tool_effects(name, {})).verdict == "confirm"
        assert tools.get_tool_risk(name) in ("medium", "high")


def test_reminder_actions_are_declared_per_operation(tools):
    assert tools.get_tool_effects("manage_reminders", {"action": "list"}).kinds == {"read"}
    assert tools.get_tool_effects("manage_reminders", {"action": "create"}).kinds == {"state"}


def test_a_builtin_tool_without_a_declaration_is_unknown_and_asks(tools):
    def new_tool() -> str:
        return ""

    new_tool.__module__ = f"{BUILTIN_TOOL_MODULE_PREFIX}new_tools"
    tools.register_function(new_tool, group="default")
    assert verdict(tools.get_tool_effects("new_tool")) == ("confirm", "unknown")
    assert tools.get_tool_risk("new_tool") == "high"


def test_a_plugin_cannot_borrow_a_builtin_declaration(tools):
    def file_read(path: str) -> str:
        return path

    tools.register_function(file_read, name="memory_search", group="plugin", risk="high")
    assert decide_tool_call(tools.get_tool_effects("memory_search")).verdict == "confirm"
    assert tools.get_tool_effects("not_registered") is None


@pytest.fixture
def plugin_tool(monkeypatch, tools):
    """Declare a plugin tool with the SDK decorator and register it as the host does."""
    monkeypatch.setattr(tool_registry, "_Entries", [])

    def declare(*, risk: str = "low", effects=None) -> str:
        @tool(name="plugin_post", group="plugin", risk=risk, effects=effects)
        def plugin_post(action: str = "") -> str:
            return action

        tool_registry.apply_registered_tools(tools)
        return "plugin_post"

    return declare


def test_a_plugin_s_declared_effects_are_used(plugin_tool, tools):
    name = plugin_tool(effects=ToolEffects.of("send", subject="plugin:demo"))
    assert verdict(tools.get_tool_effects(name, {})) == ("confirm", "send")
    assert tools.get_tool_risk(name) == "high"


def test_a_plugin_that_declares_a_read_runs_directly(plugin_tool, tools):
    name = plugin_tool(effects=ToolEffects.of("read", subject="plugin:demo"))
    assert verdict(tools.get_tool_effects(name, {})) == ("allow", "read_only")
    assert tools.get_tool_risk(name) == "low"


def test_a_plugin_marked_high_still_asks_whatever_it_declares(plugin_tool, tools):
    per_action = OperationEffects("action", {"list": ToolEffects.of("read")}, otherwise=ToolEffects.of("send"))
    name = plugin_tool(risk="high", effects=per_action)
    assert verdict(tools.get_tool_effects(name, {"action": "list"})) == ("confirm", "write")
    assert verdict(tools.get_tool_effects(name, {"action": "post"})) == ("confirm", "send")


def test_a_plugin_without_effects_goes_by_its_risk(plugin_tool, tools):
    name = plugin_tool(risk="medium")
    assert verdict(tools.get_tool_effects(name, {})) == ("confirm", "write")
