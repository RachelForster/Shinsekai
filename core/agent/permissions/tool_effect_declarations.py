"""Declared effects of the built-in role-chat tools.

Pure data, read with ``core.agent.permissions.tool_effects``. A test keeps the table in step
with the tools registered under ``ai.tools``, so a new tool cannot appear without a declaration.
"""

from __future__ import annotations

from collections.abc import Mapping

from core.agent.permissions.tool_effects import (
    DeclaredEffects,
    OperationEffects,
    ToolEffects,
)

_of = ToolEffects.of

_CHARACTERS_READ = _of("read", subject="app.characters")
_TOOLS_READ = _of("read", subject="app.tools")
_FILES_READ = _of("read", subject="local.files")  # Also checked against the authorized folders.
_FILES_WRITE = _of("write", subject="local.files")
_MEMORY = "companion.memory"
_REMINDERS = "companion.reminders"
_STAGE = _of("state", subject="companion.stage")

BUILTIN_TOOL_EFFECTS: Mapping[str, DeclaredEffects] = {
    # ai.tools.character_tools
    "get_character_info": _CHARACTERS_READ,
    "get_available_character_name_list": _CHARACTERS_READ,
    # ai.tools.chat_ui_tools
    "set_user_display_name": _of("state", subject="companion.nameplate"),
    "set_do_not_disturb": _of("state", subject="companion.do_not_disturb"),
    # ai.tools.memory_tools
    "memory_search": _of("read", subject=_MEMORY),
    "memory_remember": _of("state", subject=_MEMORY),
    "memory_forget": _of("state", subject=_MEMORY),
    # ai.tools.reminder_tools: every action only touches the companion's reminders.
    "manage_reminders": OperationEffects(
        "action",
        {"list": _of("read", subject=_REMINDERS)},
        otherwise=_of("state", subject=_REMINDERS),
    ),
    # ai.tools.tool_search
    "search_tools": _TOOLS_READ,
    "list_tool_groups": _TOOLS_READ,
    # ai.tools.file_tools: role chat keeps the reads; the rest is never offered to it.
    "file_search": _FILES_READ,
    "file_list_dir": _FILES_READ,
    "file_read": _FILES_READ,
    "file_info": _FILES_READ,
    "file_search_content": _FILES_READ,
    "file_open": _FILES_WRITE,  # Starts the system's default program for the file.
    "file_move": _FILES_WRITE,
    "file_copy": _FILES_WRITE,
    "file_delete": _FILES_WRITE,
    "file_extract": _FILES_WRITE,
    "file_write": _FILES_WRITE,
    "file_append": _FILES_WRITE,
    "file_mkdir": _FILES_WRITE,
    # ai.tools.story_tools: the story runtime's stage directions.
    "perform_intent": _STAGE,
    "apply_semantic_signal": _STAGE,
    "request_character_entry": _STAGE,
    "request_character_exit": _STAGE,
    "request_character_replace": _STAGE,
}

__all__ = ["BUILTIN_TOOL_EFFECTS"]
