"""How the user's authorized folders narrow work that is already running.

Pure functions over canonical absolute roots (``core.agent.permissions.file_identity``):

- a task keeps only what was authorized when its root task began *and* is still
  authorized now (``intersect_roots``), so neither adding nor removing a folder
  mid-task can widen it, and a removal takes effect at its next check;
- a change that stops covering any previously covered path is a revocation
  (``narrows``); it advances the authorization revision, which voids pending
  confirmations and remembered consents issued under an older revision.
"""

from __future__ import annotations

from typing import Iterable

from core.agent.permissions.permission_policy import PermissionScope, path_within


def intersect_roots(initial: Iterable[str], current: Iterable[str]) -> tuple[str, ...]:
    """Roots covering exactly the paths that both root sets cover."""
    current = tuple(current)
    common = []
    for left in initial:
        for right in current:
            if path_within(left, right):
                common.append(left)
            elif path_within(right, left):
                common.append(right)
    return PermissionScope.of(common).roots


def narrows(previous: Iterable[str], current: Iterable[str]) -> bool:
    """Whether some path under ``previous`` is no longer under ``current``."""
    current = tuple(current)
    return any(not any(path_within(root, other) for other in current) for root in previous)


def next_revision(previous: Iterable[str], revision: int, current: Iterable[str]) -> int:
    """The authorization revision after the roots changed from ``previous``."""
    return revision + 1 if narrows(previous, current) else revision


__all__ = ["intersect_roots", "narrows", "next_revision"]
