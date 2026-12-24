"""Local paths named by the assistant's app operations, decided against its folders.

The rule of the executor's own read tools (``check_native_tool``), applied to
the local paths an app operation names:

- paths the operation reads now (``core.agent.permissions.host_tool_paths``), relative to
  the task's workspace. A path that cannot be resolved safely or does not
  exist is refused without asking; the operation runs on exactly the real
  paths that were checked;
- file references a character save stores for the app to read later
  (``core.agent.permissions.character_reference_paths``), relative to the app's working
  folder (``AgentAppFolders.root``), where the bridge and the voice adapters
  resolve them. Files in the character library (``AgentAppFolders.library``)
  are the app's own and need no check. A reference is stored as given, so the
  ``characters.get`` / ``characters.save`` round trip keeps its spelling, and
  one that does not exist yet is decided by where it would be;
- local paths in the arguments of a plugin tool the operation runs
  (``core.agent.permissions.plugin_tool_paths``: declared by the plugin, or guessed
  conservatively), relative to the app's working folder where the plugin runs.
  The tool runs on the real paths that were checked; a guess that names
  nothing existing is left alone.

Each path is resolved to its real path (``..``, links and junctions are
followed); one that cannot be resolved safely is refused.
``core.agent.permissions.permission_policy`` decides it against the task's effective scope
(``resolve_task_scope``: folders authorized when the root task began that are
still authorized now, plus the task's workspaces). Inside it the call goes on;
outside it the user is asked with the ``readOutside`` card; a folder whose
files the operation reads is outside when a link below it leaves the scope.
A yes is remembered for the task chain like a native read's, but only under
the authorization revision it was given in.

The decision belongs to that revision: ``validate_host_tool_call`` registers
the call only if the revision is unchanged, otherwise it decides again.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass

from ai.tools.tool_manager import ToolManager
from core.agent.permissions.character_reference_paths import character_references
from core.agent.permissions.file_identity import canonical_path, links_leave_scope, within_any
from core.agent.permissions.host_tool_paths import named_paths, pin_paths
from core.agent.permissions.permission_policy import PermissionRequest, decide_permission
from core.agent.permissions.plugin_tool_paths import pin_plugin_paths, plugin_tool_paths
from core.agent.secret_files import REFUSED as REFUSED_SECRET
from core.agent.secret_files import is_secret_path
from core.agent.permissions.host_tool_effects import invoked_plugin_tool
from sdk.agent import AgentHostToolCall, AgentTask
from application.agent.apply_approval_level import ApprovalStep, StepApprovals
from application.agent.permissions.resolve_task_scope import AgentTaskScope

UNRESOLVED = "The path could not be resolved safely"
MISSING = "The path does not exist"
REFUSED = "The user did not allow reading this path"


@dataclass(frozen=True)
class AgentAppFolders:
    """Where the app resolves the paths it stores; trusted composition-root data."""

    root: str
    """The bridge's working folder: relative character references and plugin
    tool arguments resolve here."""
    library: tuple[str, ...] = ()
    """The character media folders; references to files inside are the app's own."""


@dataclass(frozen=True)
class HostPathConsent:
    """What the folder check decided for one call; valid under ``revision`` only."""

    revision: int
    arguments: dict
    """The call's arguments as it runs (paths it reads now replaced by the real paths checked)."""
    approved: tuple[str, ...] = ()
    """Paths outside the scope the user allowed; remembered once the call is registered."""


@dataclass(frozen=True)
class _LocalPath:
    """One local path a call names, and how the host treats it."""

    raw: str
    base: str | None
    """Folder a relative path is resolved against; ``None``: relative is unresolvable."""
    must_exist: bool = False
    guessed: bool = False
    """Taken for a path by its argument's name only: checked only if it names an existing entry."""
    lists_folder: bool = False
    reads_folder: bool = False
    owned: tuple[str, ...] = ()
    """App folders whose files need no check."""


_Pin = Callable[[list], dict]


class AgentHostToolPaths(AgentTaskScope):
    """Folder check of app operations for ``AgentService``'s host tool gate."""

    app_folders: AgentAppFolders | None = None
    approvals: StepApprovals

    def _local_paths(
        self, task: AgentTask, call: AgentHostToolCall
    ) -> tuple[tuple[_LocalPath, ...], _Pin | None] | None:
        """The local paths the call names and how it runs on the checked ones;
        ``None`` when a declared argument holds something that cannot be checked."""
        host = named_paths(call.name, call.arguments)
        if host is None:
            return None
        if host:
            cwd = self._workspace(task.session_id)
            paths = tuple(
                _LocalPath(
                    path.raw,
                    cwd,
                    must_exist=True,
                    lists_folder=path.argument.lists_folder,
                    reads_folder=path.argument.reads_folder,
                )
                for path in host
            )
            return paths, lambda targets: pin_paths(call.arguments, host, targets)
        folders = self.app_folders
        base = folders.root if folders else None
        stored = character_references(call.name, call.arguments)
        if stored is None:
            return None
        if stored:
            library = folders.library if folders else ()
            paths = tuple(_LocalPath(raw, base, owned=library) for raw in stored)
            # Stored as given: the app reads them later, a round trip keeps them as read.
            return paths, lambda _: dict(call.arguments)
        invoked = invoked_plugin_tool(call.name, call.arguments)
        if invoked is None or not invoked[0]:
            return (), None
        # The bridge runs a tool by this name only if it belongs to the plugin.
        found = plugin_tool_paths(invoked[1], ToolManager().get_tool_paths(invoked[0]))
        paths = tuple(_LocalPath(path.raw, base, guessed=path.guessed) for path in found)
        return paths, lambda targets: pin_plugin_paths(call.arguments, found, targets)

    def _path_refusal(
        self, task_id: str, call: AgentHostToolCall
    ) -> tuple[str | None, HostPathConsent | None]:
        """Why the call may not run, or the consent it runs under (``None``
        when it names no local path). Asks the user; call without ``_cv``."""
        with self._cv:
            task = self._task(task_id)
        named = self._local_paths(task, call)
        if named is None:
            return UNRESOLVED, None
        paths, pin = named
        if not paths:
            return None, None
        targets: list[str | None] = []
        checked: list[tuple[_LocalPath, str]] = []
        for path in paths:
            target = canonical_path(path.raw, path.base)
            if path.guessed and (target is None or not os.path.exists(target)):
                targets.append(None)  # Probably no path; there is nothing to read anyway.
                continue
            if target is None:
                return UNRESOLVED, None
            if not os.path.exists(target):
                if path.must_exist:
                    return MISSING, None
            elif path.lists_folder and not os.path.isdir(target):
                target = os.path.dirname(target)
            elif is_secret_path(target) and not os.path.isdir(target):
                return REFUSED_SECRET, None
            targets.append(target)
            owned = [root for root in map(canonical_path, path.owned) if root]
            if not within_any(target, owned):
                checked.append((path, target))
        with self._cv, self._store.transaction():
            current, revision = self._authorization()
            scope = self._scope(task, current)
            granted = {
                target
                for _, target in checked
                if self._granted(task, target, "read", revision) is not None
            }
        outside: list[str] = []
        for path, target in checked:
            links = False
            if path.reads_folder and os.path.isdir(target):
                links = links_leave_scope(target, scope)
            request = PermissionRequest("read", target, True, links_leave_scope=links)
            decision = decide_permission(scope, request)
            if decision.verdict == "deny":
                return UNRESOLVED, None
            if decision.verdict == "confirm" and target not in granted | set(outside):
                outside.append(target)
        if outside and not self.approvals.covers(ApprovalStep(reads=True)):
            operation = call.arguments.get("operation")
            listed = "\n".join(outside)
            if not self._confirm_with_user(
                task_id,
                "agent.confirm.readOutside",
                {
                    "path": listed,
                    "tool": call.name,
                    "operation": operation if isinstance(operation, str) else call.name,
                },
                f"Allow the agent to read outside its authorized folders?\n{listed}",
            ):
                return REFUSED, None
            return None, HostPathConsent(revision, pin(targets), tuple(outside))
        return None, HostPathConsent(revision, pin(targets))

    def _consent_current(self, consent: HostPathConsent | None) -> bool:
        """No folder was removed since the decision; in ``_cv`` and a transaction."""
        return consent is None or self._authorization()[1] == consent.revision

    def _remember_consent(self, task: AgentTask, consent: HostPathConsent | None) -> None:
        """Keep the user's yes for the task chain; in ``_cv`` and a transaction."""
        for target in consent.approved if consent else ():
            self._save_grant(task, target, "read", None, consent.revision)

    @staticmethod
    def _pinned(call: AgentHostToolCall, consent: HostPathConsent | None) -> AgentHostToolCall:
        """The call as it runs: on the real paths that were checked."""
        if consent is None:
            return call
        return call.model_copy(update={"arguments": consent.arguments})


__all__ = ["AgentAppFolders", "AgentHostToolPaths", "HostPathConsent"]
