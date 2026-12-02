"""Long-term memory runtime, SOLID ports, and operations."""

from __future__ import annotations

import importlib
from typing import Any

_EXPORTS = {
    "HybridMemoryEngine": ("ai.memory.engine", "HybridMemoryEngine"),
    "MemoryAutoHooks": ("ai.memory.hooks", "MemoryAutoHooks"),
    "MemoryWriteQueue": ("ai.memory.queue", "MemoryWriteQueue"),
    "check_mem0_status": ("ai.memory.runtime", "check_mem0_status"),
    "check_memory_status": ("ai.memory.runtime", "check_memory_status"),
    "install_memory_hooks": ("ai.memory.hooks", "install_memory_hooks"),
    "memory_forget": ("ai.memory.operations", "memory_forget"),
    "memory_forget_and_list": ("ai.memory.operations", "memory_forget_and_list"),
    "memory_list": ("ai.memory.operations", "memory_list"),
    "memory_remember": ("ai.memory.operations", "memory_remember"),
    "memory_remember_and_list": ("ai.memory.operations", "memory_remember_and_list"),
    "memory_search": ("ai.memory.operations", "memory_search"),
}

__all__ = sorted(_EXPORTS)


def __getattr__(name: str) -> Any:
    target = _EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    value = getattr(importlib.import_module(module_name), attr_name)
    globals()[name] = value
    return value
