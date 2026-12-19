"""Shared permission policy for the role chat's tool calls.

Every other tool is judged by its declared effects (``core.agent.permissions.tool_effects``):
reads and changes to the companion's own state run, while writes, outbound
sends, possible costs and unknown effects (an MCP tool without annotations)
ask the user first.

The role chat keeps only read-only file tools. Each call is resolved to the
real path the tool will touch (same rules as ``core.media.file_operations``:
relative paths start at the user's home) and checked with the same policy the
Agent executor uses. Out-of-scope reads ask the user; anything that cannot be
resolved exactly is refused, never allowed. Tools that change files are not
role-chat tools at all and are refused here as a second line of defence.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from pathlib import Path

from ai.tools.file_tools import FILE_MANAGE_TOOL_NAMES
from ai.tools.tool_manager import ToolManager
from core.agent.permissions.file_identity import build_scope, canonical_path, links_leave_scope
from core.agent.permissions.permission_policy import PermissionRequest, decide_permission
from core.agent.permissions.tool_effects import decide_tool_call

# Tool name -> (path argument, default value, whether the call walks a tree).
READ_TOOL_TARGETS: dict[str, tuple[str, str | None, bool]] = {
    "file_read": ("path", None, False),
    "file_info": ("path", None, False),
    "file_list_dir": ("path", ".", False),
    "file_search": ("dir_path", "~", True),
    "file_search_content": ("dir_path", "~", True),
}
# Glob arguments of tree-walking tools; a pattern must not leave its base folder.
PATTERN_ARGUMENTS = {"file_search": "pattern", "file_search_content": "file_pattern"}
_PATTERN_ESCAPES = ("/", "\\", ":", "..")


def _target(raw: object, *, home: str, tree: bool) -> str | None:
    if tree and raw == "~":
        return canonical_path(home)
    if isinstance(raw, str) and raw.startswith("~"):
        # The tools do not expand "~" (they read "<home>/~/..."); refuse instead of guessing.
        return None
    return canonical_path(raw, home)


def _effects_verdict(tool_name: str, args_text: str, tools: ToolManager) -> str:
    try:
        arguments = json.loads(args_text or "{}")
    except (TypeError, ValueError):
        arguments = None  # Operation-dependent effects then fall back to the tool's default.
    effects = tools.get_tool_effects(tool_name, arguments)
    if effects is None:
        return "allow"  # No such tool: nothing can run under this name.
    return decide_tool_call(effects).verdict


def check_chat_tool_permission(
    tool_name: str,
    args_text: str,
    *,
    authorized_dirs: Iterable[str],
    home: str | None = None,
    tools: ToolManager | None = None,
) -> str:
    """``allow``, ``confirm`` or ``deny`` for one role-chat tool call."""
    if tool_name in FILE_MANAGE_TOOL_NAMES:
        return "deny"
    spec = READ_TOOL_TARGETS.get(tool_name)
    if spec is None:
        return _effects_verdict(tool_name, args_text, tools if tools is not None else ToolManager())
    try:
        args = json.loads(args_text or "{}")
    except (TypeError, ValueError):
        return "deny"
    if not isinstance(args, dict):
        return "deny"
    key, default, tree = spec
    pattern = args.get(PATTERN_ARGUMENTS.get(tool_name, ""), "*")
    if not isinstance(pattern, str) or any(part in pattern for part in _PATTERN_ESCAPES):
        return "confirm"
    raw = args.get(key, default)
    home = home if home is not None else str(Path.home())
    target = _target(raw, home=home, tree=tree)
    scope = build_scope(authorized_dirs)
    links = False
    if target is not None and tree and scope.contains(target):
        links = links_leave_scope(target, scope)
    decision = decide_permission(
        scope,
        PermissionRequest(action="read", target=target, target_exists=True, links_leave_scope=links),
    )
    return decision.verdict


__all__ = ["READ_TOOL_TARGETS", "check_chat_tool_permission"]
