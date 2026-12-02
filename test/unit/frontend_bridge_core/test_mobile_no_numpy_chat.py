"""Tests proving mobile embedded chat startup and memory tools bypass NumPy."""

from __future__ import annotations

import sys
from types import SimpleNamespace
from typing import Any


def test_mobile_memory_capability_and_tools_bypass_numpy(
    monkeypatch,
) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    for blocked in ("numpy", "ai.memory.operations", "ai.memory.media_assets"):
        monkeypatch.setitem(sys.modules, blocked, None)

    from application.chat.capabilities.contracts import (
        SessionRuntimeCapabilityContext,
        StartupCapabilityContext,
    )
    from application.chat.capabilities.memory import (
        MemorySessionCapability,
        is_memory_auto_enabled,
    )
    from ai.tools.memory_tools import (
        _tool_memory_forget,
        _tool_memory_remember,
        _tool_memory_search,
    )

    assert is_memory_auto_enabled() is False

    cap = MemorySessionCapability()
    assert cap.init_chat_flags() == {"memory_enabled": False}
    cap.on_llm_ready(
        StartupCapabilityContext(
            args=SimpleNamespace(),
            config=SimpleNamespace(),
            llm_adapter=None,
            llm_manager=None,
            plugin_manager=None,
            hook_dispatcher=None,
            character_names=("星奈",),
        )
    )
    assert cap.turn_context_providers() == ()

    emitted: list[dict[str, Any]] = []
    cap.configure_session_runtime(
        SessionRuntimeCapabilityContext(
            mode="stream",
            args=SimpleNamespace(),
            config=SimpleNamespace(),
            startup=SimpleNamespace(),
            runtime=SimpleNamespace(),
            transport=SimpleNamespace(emit=emitted.append),
            ui_updates=None,
            chat_turn_service=None,
            app_runtime=None,
        )
    )
    assert emitted == []

    cap.command_handlers()["set-memory-mode"]({"memoryMode": "isolated"})
    cap.on_shutdown()

    assert _tool_memory_search("hello")["status"] == "unavailable"
    assert _tool_memory_remember("fact")["status"] == "unavailable"
    assert _tool_memory_forget("id-1")["status"] == "unavailable"
