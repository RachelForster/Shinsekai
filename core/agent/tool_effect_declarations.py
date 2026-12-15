"""Declared effects of the built-in role-chat tools and the assistant's app operations.

Pure data, read with ``core.agent.tool_effects``. Tests keep the tables in step
with the tools registered under ``ai.tools`` and with the bridge's operation
allowlist, so a new tool or operation cannot appear without a declaration.
"""

from __future__ import annotations

from collections.abc import Mapping

from core.agent.tool_effects import (
    DeclaredEffects,
    OperationEffects,
    ToolEffects,
    resolve_effects,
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

# Role-chat delegation tools (``ai.tools.agent_tools``). They are registered only
# when the chat has a delegation requester, so they are kept apart from
# ``BUILTIN_TOOL_EFFECTS``. Handing out a job always asks first: the executor may
# spend model calls, reach the network and change files (its own approvals still
# apply on top). Cancelling or relaying the user's words only changes the job.
_AGENT_TASKS = "agent.tasks"
AGENT_DELEGATION_TOOL_EFFECTS: Mapping[str, DeclaredEffects] = {
    "request_agent": _of("write", "send", "cost", subject=_AGENT_TASKS),
    "cancel_agent_task": _of("state", subject=_AGENT_TASKS),
    "answer_agent_question": _of("state", subject=_AGENT_TASKS),
}

_PLUGINS = "app.plugins"
_GENERATE = _of("write", "send", "cost", subject="app.characters")

# Host tools of the assistant (``frontend_bridge_core.transport.agent_http_tools``).
HOST_TOOL_EFFECTS: Mapping[str, OperationEffects] = {
    "shinsekai.bridge.read": OperationEffects(
        "operation",
        {
            "app.status": _of("read", subject="app.status"),
            "app.config": _of("read", subject="app.config"),
            "characters.list": _CHARACTERS_READ,
            "characters.get": _CHARACTERS_READ,
            "plugins.list": _of("read", subject=_PLUGINS),
            "plugins.status": _of("read", subject=_PLUGINS),
            "plugins.registry": _of("read", subject=_PLUGINS),
            "plugins.inspect": _of("read", subject=_PLUGINS),
            "plugins.tools": _of("read", subject=_PLUGINS),
            "tasks.get": _of("read", subject="app.tasks"),
            "logs.list": _of("read", subject="app.logs"),
            "logs.read": _of("read", subject="app.logs"),
            # Lists a folder; its path is checked against the authorized folders
            # first (``core.agent.host_tool_paths``), like the executor's ``ls``.
            "files.browse": _of("read", subject="local.files"),
            "tts.environment": _of("read", subject="app.tts"),
        },
    ),
    "shinsekai.bridge.write": OperationEffects(
        "operation",
        {
            # Used only when the invoked plugin tool cannot be found: see
            # ``invoked_plugin_tool``. Plugin UI actions declare nothing.
            "plugins.tools.invoke": ToolEffects.unknown(subject="app.plugins.tools"),
            "plugins.action": ToolEffects.unknown(subject=_PLUGINS),
            "characters.save": _of("write", subject="app.characters"),
            "characters.sprites.import": _of("write", subject="app.characters"),
            "characters.sprites.plan": _of("send", "cost", subject="app.characters"),
            "characters.sprites.render": _GENERATE,
            "characters.sprites.remove_background": _of("write", subject="app.characters"),
            "characters.sprites.import_generated": _of("write", subject="app.characters"),
            "characters.voice.prepare": _GENERATE,
            "plugins.install": _of("write", "send", subject=_PLUGINS),
            "plugins.enable": _of("write", subject=_PLUGINS),
            "plugins.configure": _of("write", subject=_PLUGINS),
            "tasks.cancel": _of("write", subject="app.tasks"),
            "tts.install": _of("write", "send", subject="app.tts"),
        },
    ),
}


# This call runs one plugin tool, so its effects are that tool's own declaration
# (the SDK risk role chat uses), which the host looks up by the tool's name.
PLUGIN_TOOL_INVOCATION = ("shinsekai.bridge.write", "plugins.tools.invoke")


def invoked_plugin_tool(tool_name: str, arguments: object) -> tuple[str, dict] | None:
    """The plugin tool a host call runs and that tool's own arguments; ``None``
    if the call runs no plugin tool. A missing tool name is ``""``."""
    if not isinstance(arguments, Mapping):
        return None
    if (tool_name, arguments.get("operation")) != PLUGIN_TOOL_INVOCATION:
        return None
    params, body = arguments.get("params"), arguments.get("body")
    name = params.get("tool_name") if isinstance(params, Mapping) else None
    inner = body.get("arguments") if isinstance(body, Mapping) else None
    return (
        name if isinstance(name, str) else "",
        dict(inner) if isinstance(inner, Mapping) else {},
    )


def host_tool_effects(tool_name: str, effect_kind: str, arguments: object) -> ToolEffects:
    """Declared effects of one host tool call; an undeclared tool falls back to
    the ``effect_kind`` its trusted registration gave (``execute`` is unknown)."""
    declared = HOST_TOOL_EFFECTS.get(tool_name)
    if declared is not None:
        return resolve_effects(declared, arguments)
    if effect_kind in ("read", "write"):
        return _of(effect_kind, subject=tool_name)
    return ToolEffects.unknown(subject=tool_name)


__all__ = [
    "AGENT_DELEGATION_TOOL_EFFECTS",
    "BUILTIN_TOOL_EFFECTS",
    "HOST_TOOL_EFFECTS",
    "PLUGIN_TOOL_INVOCATION",
    "host_tool_effects",
    "invoked_plugin_tool",
]
