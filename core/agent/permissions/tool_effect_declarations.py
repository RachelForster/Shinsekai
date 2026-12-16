"""Declared effects of the assistant's app operations (bridge host tools).

Pure data, read with ``core.agent.permissions.tool_effects``. Tests keep the table in step
with the bridge's operation allowlist, so a new operation cannot appear without a declaration.
Built-in role-chat tools declare their own effects directly on ``@tool(..., effects=...)``.
"""

from __future__ import annotations

from collections.abc import Mapping

from core.agent.permissions.tool_effects import (
    OperationEffects,
    ToolEffects,
    resolve_effects,
)

_of = ToolEffects.of

_CHARACTERS_READ = _of("read", subject="app.characters")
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
            # first (``core.agent.permissions.host_tool_paths``), like the executor's ``ls``.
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
# (``@tool(..., effects=...)`` / SDK risk), which the host looks up by the tool's name.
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
    "HOST_TOOL_EFFECTS",
    "PLUGIN_TOOL_INVOCATION",
    "host_tool_effects",
    "invoked_plugin_tool",
]
