"""Effective permission scope of a task, the authorization revision and consents.

- The root task snapshots the folders authorized when it first needs a scope.
  Every later check uses that snapshot intersected with the folders authorized
  *now*: adding a folder never widens a running task, removing one narrows it
  at its next check (already finished effects are not undone).
- Task workspaces are listed separately and are not affected by the folders.
- Every removal advances the authorization revision (``authorization`` record).
  A consent remembered for a task, a pending card and a handoff only count under
  the revision they were issued in; the gate decides again otherwise.
"""

from __future__ import annotations

import os
from collections.abc import Sequence

from core.agent.permissions.authorization_scope import intersect_roots, next_revision
from core.agent.permissions.file_identity import FileVersion, build_scope, canonical_path
from core.agent.permissions.permission_policy import PermissionScope, path_within
from sdk.agent import AgentTask
from application.agent.execution.record_task_events import AgentTaskRecords
from application.agent.permissions.verify_native_writes import _target_key


class AgentTaskScope(AgentTaskRecords):
    """Scope and consent records of ``AgentService``; callers hold ``_cv``."""

    def _workspace(self, session_id: str) -> str | None:
        return self._session_record(session_id).get("projectDir") or self._private_workspace(session_id)

    def _private_workspace(self, session_id: str) -> str | None:
        state = self.backend_config.state_ref
        if not state:
            return None
        return canonical_path(os.path.join(state, session_id, "workspace"))

    def _authorization(self) -> tuple[tuple[str, ...], int]:
        """Folders authorized now and their revision; run inside a transaction."""
        current = build_scope([str(path) for path in self.authorized_roots()]).roots
        record = self._store.get("authorization", "folders") or {"roots": [], "revision": 0}
        if list(current) != record["roots"]:
            record = {
                "roots": list(current),
                "revision": next_revision(record["roots"], record["revision"], current),
            }
            self._store.put("authorization", "folders", record)
        return current, record["revision"]

    def _scope(self, task: AgentTask, current: Sequence[str]) -> PermissionScope:
        """Initial folders still authorized, plus the task chain's workspaces.

        Runs inside a transaction: the first call snapshots the root's folders.
        """
        root = task.root_task_id or task.task_id
        # A project is a revocable user folder, never a permanently trusted workspace.
        workspace = self._private_workspace(task.session_id)
        snapshot = self._store.get("scope", root)
        if snapshot is None:
            snapshot = {"roots": list(current), "workspaces": [workspace] if workspace else []}
            self._store.put("scope", root, snapshot)
        elif "workspaces" not in snapshot:
            snapshot = self._split_workspaces(snapshot["roots"])
        authorized = intersect_roots(snapshot["roots"], current)
        return PermissionScope.of([*authorized, *snapshot["workspaces"], workspace])

    def _split_workspaces(self, roots: list[str]) -> dict:
        """A snapshot saved before workspaces were listed apart from the folders."""
        state = self.backend_config.state_ref
        base = canonical_path(state) if state else None
        workspaces = [root for root in roots if base and path_within(root, base)]
        return {
            "roots": [root for root in roots if root not in workspaces],
            "workspaces": workspaces,
        }

    def _granted(
        self, task: AgentTask, target: str, action: str, revision: int
    ) -> dict | None:
        """The task's remembered consent for ``target``, if still valid."""
        grant = self._store.get(
            "grant", _target_key(task.root_task_id or task.task_id, target)
        )
        if (
            grant is None
            or grant.get("authRevision") != revision
            or (action == "modify" and grant["action"] != "modify")
        ):
            return None
        return grant

    def _save_grant(
        self,
        task: AgentTask,
        target: str,
        action: str,
        version: FileVersion | None,
        revision: int,
    ) -> None:
        """Remember the user's consent for the task chain; run inside a transaction."""
        root = task.root_task_id or task.task_id
        self._store.put(
            "grant",
            _target_key(root, target),
            {
                "rootTaskId": root,
                "target": target,
                "action": action,
                "version": version.to_record() if version else None,
                "authRevision": revision,
            },
        )


__all__ = ["AgentTaskScope"]
