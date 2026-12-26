"""Unit tests for explicit built-in tool discovery."""

from __future__ import annotations

import pytest

from ai.tools.discovery import (
    DESKTOP_ONLY_TOOL_MODULES,
    MANUAL_TOOL_MODULES,
    discover_builtin_tools,
    list_builtin_tool_modules,
)

pytestmark = pytest.mark.unit


def test_list_builtin_tool_modules_includes_expected_modules_and_excludes_manual() -> None:
    desktop_modules = list_builtin_tool_modules(include_desktop_only=True)
    assert set(desktop_modules) >= {
        "character_tools",
        "chat_ui_tools",
        "file_tools",
        "memory_tools",
        "reminder_tools",
        "story_tools",
        "tool_search",
    }
    assert MANUAL_TOOL_MODULES.isdisjoint(desktop_modules)
    assert "tool_manager" not in desktop_modules
    assert "tool_executor" not in desktop_modules


def test_list_builtin_tool_modules_skips_desktop_only_on_mobile(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("ai.tools.discovery.is_mobile", lambda: True)
    mobile_modules = list_builtin_tool_modules()
    assert DESKTOP_ONLY_TOOL_MODULES.isdisjoint(mobile_modules)
    assert "character_tools" in mobile_modules
    assert "tool_search" in mobile_modules


def test_discover_builtin_tools_respects_skip_modules() -> None:
    imported = discover_builtin_tools(
        include_desktop_only=True,
        skip_modules=("memory_tools",),
    )
    assert "ai.tools.memory_tools" not in imported
    assert "ai.tools.character_tools" in imported
    assert "ai.tools.tool_search" in imported
