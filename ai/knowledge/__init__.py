"""Knowledge AI capabilities and store operations."""

from __future__ import annotations

import importlib
from typing import Any

_EXPORTS = {
    "add_knowledge_entry": ("ai.knowledge.operations", "add_knowledge_entry"),
    "search_knowledge": ("ai.knowledge.operations", "search_knowledge"),
    "search_local_knowledge_entries": (
        "ai.knowledge.operations",
        "search_local_knowledge_entries",
    ),
}

__all__ = [
    "search_local_knowledge_entries",
    "add_knowledge_entry",
    "search_knowledge",
]


def __getattr__(name: str) -> Any:
    target = _EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    value = getattr(importlib.import_module(module_name), attr_name)
    globals()[name] = value
    return value
