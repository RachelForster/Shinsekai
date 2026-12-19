"""LLM tool wrappers for long-term memory.

The memory implementation lives under :mod:`ai.memory`; this module stays a
thin LLM-facing wrapper and avoids eager native imports during tool registration.
"""

from __future__ import annotations

import importlib
from typing import Any

from sdk.desktop_only import is_mobile
from sdk.tool_effects import ToolEffects
from sdk.tool_registry import tool

_MEMORY = "companion.memory"


def _memory_unavailable_payload() -> dict[str, Any]:
    return {
        "status": "unavailable",
        "message": "Long-term memory is unavailable on this runtime.",
    }

_LAZY_EXPORTS = {
    "_build_mem0_config": ("ai.memory.config", "build_mem0_config"),
    "_get_mem0": ("ai.memory.runtime", "get_mem0"),
    "_is_embedding_model_cached": ("ai.memory.config", "is_embedding_model_cached"),
    "check_mem0_status": ("ai.memory.runtime", "check_mem0_status"),
    "dialogue_memory_kind": ("ai.memory.extraction", "dialogue_memory_kind"),
    "memory_forget": ("ai.memory.operations", "memory_forget"),
    "memory_remember": ("ai.memory.operations", "memory_remember"),
    "memory_search": ("ai.memory.operations", "memory_search"),
}

__all__ = [
    "_build_mem0_config",
    "_get_mem0",
    "_is_embedding_model_cached",
    "check_mem0_status",
    "memory_forget",
    "memory_remember",
    "memory_search",
]


def __getattr__(name: str) -> Any:
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    value = getattr(importlib.import_module(module_name), attr_name)
    globals()[name] = value
    return value


@tool(
    name="memory_search",
    group="memory",
    description=(
        "Search YOUR long-term memory (including older or dormant memories when queried directly). "
        "character_name: YOUR OWN full name from dialog (the character who is speaking). "
        "When you are playing a character, use that character's name. "
        "query: Chinese, Japanese, or English keywords or time hints (e.g. '昨天 约定', '京都 红叶'). "
        "Call BEFORE using cross-session info. "
        "NOTE: first call may return status:'loading'. "
        "If you get status:'loading', follow the message instruction — do NOT retry this tool or any memory_* tool."
    ),
    effects=ToolEffects.of("read", subject=_MEMORY),
)
def _tool_memory_search(
    query: str,
    character_name: str = "user",
    limit: int = 10,
) -> dict[str, Any]:
    if is_mobile():
        return _memory_unavailable_payload()
    try:
        from ai.memory.operations import memory_search as _memory_search
    except ModuleNotFoundError:
        return _memory_unavailable_payload()

    return _memory_search(query, character_name=character_name, limit=limit)


@tool(
    name="memory_remember",
    group="memory",
    description=(
        "Save a durable fact or promise to YOUR memory. "
        "character_name: YOUR OWN full name from dialog (the character who is speaking). "
        "When you are playing 狛枝凪斗, use '狛枝凪斗', NOT 'user'. "
        "content: the concrete fact in Chinese, Japanese, or English. "
        "Only use character_name='user' for public facts about the human user, not about yourself. "
        "slot_key: optional conflict-update key (e.g. 'profile:favorite_drink') when updating a changeable preference. "
        "kind: optional 'episodic' (default), 'profile', or 'promise'. "
        "NOTE: first call may return status:'loading'. If so, follow the message — do NOT retry any memory_* tool."
    ),
    effects=ToolEffects.of("state", subject=_MEMORY),
)
def _tool_memory_remember(
    content: str,
    character_name: str = "user",
    slot_key: str = "",
    kind: str = "episodic",
) -> dict[str, Any]:
    if is_mobile():
        return _memory_unavailable_payload()
    try:
        from ai.memory.extraction import dialogue_memory_kind as _dialogue_memory_kind
        from ai.memory.operations import memory_remember as _memory_remember
    except ModuleNotFoundError:
        return _memory_unavailable_payload()

    extra: dict[str, Any] = {}
    if slot_key:
        extra["slot_key"] = slot_key
    kind = _dialogue_memory_kind(kind)
    if kind != "episodic":
        extra["kind"] = kind
    return _memory_remember(content, character_name=character_name, **extra)


@tool(
    name="memory_forget",
    group="memory",
    description=(
        "Delete a memory entry. memory_id comes from a memory_search result's id field. "
        "NOTE: first call may return status:'loading'. If so, follow the message — do NOT retry any memory_* tool."
    ),
    effects=ToolEffects.of("state", subject=_MEMORY),
)
def _tool_memory_forget(memory_id: str) -> dict[str, Any]:
    if is_mobile():
        return _memory_unavailable_payload()
    try:
        from ai.memory.operations import memory_forget as _memory_forget
    except ModuleNotFoundError:
        return _memory_unavailable_payload()

    return _memory_forget(memory_id)
