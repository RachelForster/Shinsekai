"""One permission rule set for Agent executors and the role chat's file tools.

Decisions are pure: callers pass targets that were already resolved to real,
absolute paths (``core.agent.permissions.file_identity``), so ``..``, symbolic links,
relative spellings and Windows case or drive spellings cannot leave the scope
unnoticed. The scope is assembled by the host from the task workspace and the
directories the user authorized in settings; a model can neither supply nor
widen it.

Rules:

- reading inside the scope is allowed; reading outside it needs confirmation;
- creating a file inside the scope is allowed;
- overwriting, deleting, moving, executing a command and sending something out
  need confirmation; writing outside the scope needs confirmation;
- a target that cannot be resolved is denied.

Who gives a confirmation depends on the user's permission level, which the
application applies on top. ``is_routine_edit`` names the one write it may take
as safe by itself: changing a passage of a file inside the scope.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Iterable, Literal

PermissionAction = Literal["read", "write", "delete", "move", "execute", "send"]
PermissionVerdict = Literal["allow", "confirm", "deny"]


def _key(path: str) -> str:
    return os.path.normcase(os.path.normpath(path))


def path_within(path: str, root: str) -> bool:
    """Whether canonical ``path`` is ``root`` or lies below it."""
    child, parent = _key(path), _key(root)
    try:
        return os.path.commonpath([child, parent]) == parent
    except ValueError:  # Different drives, or a relative/absolute mix.
        return False


@dataclass(frozen=True)
class PermissionScope:
    """Canonical absolute roots the current task may read and create files in."""

    roots: tuple[str, ...] = ()

    @classmethod
    def of(cls, roots: Iterable[str | None]) -> PermissionScope:
        unique: dict[str, str] = {}
        for root in roots:
            if root and os.path.isabs(root):
                unique.setdefault(_key(root), root)
        return cls(tuple(unique.values()))

    def contains(self, path: str) -> bool:
        return any(path_within(path, root) for root in self.roots)


@dataclass(frozen=True)
class PermissionRequest:
    action: PermissionAction
    target: str | None = None
    """Canonical absolute path; ``None`` when the host could not resolve it."""
    target_exists: bool = False
    created_by_task: bool = False
    """The target did not exist before this task created it."""
    links_leave_scope: bool | None = False
    """For a searched directory: a link below it resolves outside the scope
    (``True``) or the host could not finish checking (``None``)."""


@dataclass(frozen=True)
class PermissionDecision:
    verdict: PermissionVerdict
    reason: str
    """Stable code: in_scope, outside_scope, links_outside, unresolved,
    overwrite, delete, move, execute or send."""


def decide_permission(
    scope: PermissionScope, request: PermissionRequest
) -> PermissionDecision:
    if request.action in ("execute", "send"):
        return PermissionDecision("confirm", request.action)
    if request.target is None or not os.path.isabs(request.target):
        return PermissionDecision("deny", "unresolved")
    if not scope.contains(request.target):
        return PermissionDecision("confirm", "outside_scope")
    if request.links_leave_scope is not False:
        return PermissionDecision("confirm", "links_outside")
    if request.action in ("delete", "move"):
        return PermissionDecision("confirm", request.action)
    if request.action == "write" and request.target_exists and not request.created_by_task:
        return PermissionDecision("confirm", "overwrite")
    return PermissionDecision("allow", "in_scope")


# Programs act on files in these folders by themselves (hooks, editor tasks).
_ACTED_ON = frozenset({".git", ".hg", ".husky", ".vscode", ".idea"})


def is_routine_edit(request: PermissionRequest, decision: PermissionDecision) -> bool:
    """Whether changing a passage of the target is an ordinary edit inside the scope."""
    if decision.reason != "overwrite" or request.target is None:
        return False
    parts = os.path.normcase(request.target).replace("\\", "/").split("/")
    return _ACTED_ON.isdisjoint(parts)


__all__ = [
    "PermissionAction",
    "PermissionDecision",
    "PermissionRequest",
    "PermissionScope",
    "PermissionVerdict",
    "decide_permission",
    "is_routine_edit",
    "path_within",
]
