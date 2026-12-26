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

Where a yes is needed, the user's permission level (``apply_approval_level``) may
give it: the call comes back as ``approved``. Reading needs none at any level.
Files that hold keys are refused at every level.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from pathlib import Path

from ai.tools.file_tools import FILE_MANAGE_TOOL_NAMES
from ai.tools.tool_manager import ToolManager
from core.agent.permissions.file_identity import build_scope, canonical_path, links_leave_scope
from core.agent.permissions.permission_policy import PermissionRequest, decide_permission
from core.agent.secret_files import is_secret_path
from core.agent.permissions.tool_effects import decide_tool_call, has_routine_effects
from application.agent.apply_approval_level import ApprovalStep, StepApprovals
from application.agent.permissions.validate_host_tool_call import describe_call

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


def _effects_verdict(
    tool_name: str, args_text: str, tools: ToolManager, approvals: StepApprovals, user_words: str
) -> str:
    try:
        arguments = json.loads(args_text or "{}")
    except (TypeError, ValueError):
        arguments = None  # Operation-dependent effects then fall back to the tool's default.
    effects = tools.get_tool_effects(tool_name, arguments)
    if effects is None:
        return "allow"  # No such tool: nothing can run under this name.
    verdict = decide_tool_call(effects).verdict
    if verdict != "confirm":
        return verdict
    step = ApprovalStep(
        {
            "tool": tool_name,
            "arguments": describe_call(arguments) if isinstance(arguments, dict) else args_text,
            "effects": ",".join(sorted(effects.kinds)) if effects.known else "unknown",
        },
        routine=has_routine_effects(effects),
        user_words=user_words,
    )
    return "approved" if approvals.covers(step) else "confirm"


def check_chat_tool_permission(
    tool_name: str,
    args_text: str,
    *,
    authorized_dirs: Iterable[str],
    home: str | None = None,
    tools: ToolManager | None = None,
    approvals: StepApprovals | None = None,
    user_words: str = "",
) -> str:
    """``allow``, ``approved``, ``confirm`` or ``deny`` for one role-chat tool call.

    ``user_words``: what the user last said, for the fast model's judgement.
    """
    approvals = approvals or StepApprovals()
    if tool_name in FILE_MANAGE_TOOL_NAMES:
        return "deny"
    spec = READ_TOOL_TARGETS.get(tool_name)
    if spec is None:
        return _effects_verdict(
            tool_name,
            args_text,
            tools if tools is not None else ToolManager(),
            approvals,
            user_words,
        )
    try:
        args = json.loads(args_text or "{}")
    except (TypeError, ValueError):
        return "deny"
    if not isinstance(args, dict):
        return "deny"
    key, default, tree = spec
    pattern = args.get(PATTERN_ARGUMENTS.get(tool_name, ""), "*")
    if not isinstance(pattern, str) or any(part in pattern for part in _PATTERN_ESCAPES):
        step = ApprovalStep({"tool": tool_name, "arguments": args_text}, user_words=user_words)
        return "approved" if approvals.covers(step) else "confirm"
    raw = args.get(key, default)
    home = home if home is not None else str(Path.home())
    target = _target(raw, home=home, tree=tree)
    if tool_name == "file_read" and target is not None and is_secret_path(target):
        return "deny"
    scope = build_scope(authorized_dirs)
    links = False
    if target is not None and tree and scope.contains(target):
        links = links_leave_scope(target, scope)
    request = PermissionRequest(
        action="read", target=target, target_exists=True, links_leave_scope=links
    )
    decision = decide_permission(scope, request)
    if decision.verdict == "confirm" and approvals.covers(ApprovalStep(reads=True)):
        return "approved"
    return decision.verdict


__all__ = ["READ_TOOL_TARGETS", "check_chat_tool_permission"]
