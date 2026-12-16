"""Every built-in tool declares its effects, and the role chat's everyday tools never ask."""

from __future__ import annotations

import pytest

import ai.llm.template.integrations.tools  # noqa: F401  (imports every built-in tool module)
from ai.tools.file_tools import FILE_MANAGE_TOOL_NAMES
from ai.tools.tool_manager import BUILTIN_TOOL_MODULE_PREFIX, ToolManager
from core.agent.permissions.tool_effect_declarations import BUILTIN_TOOL_EFFECTS
from core.agent.permissions.tool_effects import decide_tool_call, may_need_confirmation
from sdk.tool_registry import iter_registered_tools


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


def test_declarations_match_the_registered_builtin_tools():
    names = {name or fn.__name__ for fn, name, *_ in builtin_entries()}
    assert names == set(BUILTIN_TOOL_EFFECTS)


def test_role_chat_builtin_tools_run_without_asking(tools):
    for name in BUILTIN_TOOL_EFFECTS:
        if name in FILE_MANAGE_TOOL_NAMES:
            continue
        assert not may_need_confirmation(BUILTIN_TOOL_EFFECTS[name]), name
        assert tools.get_tool_risk(name) == "low", name


def test_tools_that_change_files_would_ask_and_never_fail_open(tools):
    for name in FILE_MANAGE_TOOL_NAMES:
        assert decide_tool_call(tools.get_tool_effects(name, {})).verdict == "confirm"
        assert tools.get_tool_risk(name) in ("medium", "high")


def test_reminder_actions_are_declared_per_operation(tools):
    assert tools.get_tool_effects("manage_reminders", {"action": "list"}).kinds == {"read"}
    assert tools.get_tool_effects("manage_reminders", {"action": "create"}).kinds == {"state"}


def test_a_plugin_cannot_borrow_a_builtin_declaration(tools):
    def file_read(path: str) -> str:
        return path

    tools.register_function(file_read, name="memory_search", group="plugin", risk="high")
    assert decide_tool_call(tools.get_tool_effects("memory_search")).verdict == "confirm"
    assert tools.get_tool_effects("not_registered") is None
