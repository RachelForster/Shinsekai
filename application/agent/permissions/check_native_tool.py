"""Host gate for the executor's built-in tools (Pi ``read``/``grep``/``find``/``ls``/``edit``...).

Every built-in call is checked here before it runs (Pi awaits the extension's
``tool_call`` hook). The host resolves the real target, applies the shared
permission policy and the user's permission level (``apply_approval_level``), asks
the user when they say so, and pins the call to the exact path it checked. Writes are recorded ahead (prior version, expected
result) so a lost executor can be verified from the file content later.

A decision belongs to the authorization revision it was made under
(``resolve_task_scope``). If folders were removed while a card waited for the
user, the answer is void and the call is decided again before it may run.

The final transaction that registers a call re-checks the task state, the call
ID, the revision and (for writes) the single-file binding and the file
version, so two concurrent calls cannot both pass on one earlier look.
"""

from __future__ import annotations

import base64
import os
import time
from collections import deque

from core.agent.permissions.edit_preview import expected_after_edit, expected_after_write
from core.agent.permissions.file_identity import (
    FileVersion,
    canonical_path,
    file_identity,
    links_leave_scope,
    read_bytes,
    read_version,
    same_target,
)
from core.agent.command_approval import (
    is_reading_command,
    is_routine_command,
    project_scripts,
)
from core.agent.permissions.permission_policy import (
    PermissionDecision,
    PermissionRequest,
    decide_permission,
    is_routine_edit,
)
from core.agent.secret_files import (
    REFUSED,
    SEARCH_EXCLUSION,
    filter_may_match_secrets,
    is_secret_path,
    names_secret_file,
)
from sdk.agent import (
    EXTERNAL_STEP_TOOL,
    AgentInputRequest,
    AgentNativeToolCheck,
    AgentNativeToolVerdict,
    AgentRequestError,
    AgentTask,
)
from application.agent.apply_approval_level import (
    ApprovalStep,
    StepApprovals,
    approval_step,
)
from application.agent.confirm_external_step import AgentExternalStepChecks
from application.agent.permissions.migrate_session_permissions import (
    LEGACY_SIDE_EFFECT_REASON,
    side_effects_blocked,
)
from application.agent.execution.limit_task_budget import native_operation
from application.agent.execution.record_task_events import _fingerprint, _id
from application.agent.permissions.resolve_task_scope import AgentTaskScope
from application.agent.permissions.verify_native_writes import (
    AgentNativeWriteRecords,
    _target_key,
    native_call_id,
)

READ_TOOLS = ("read", "grep", "find", "ls")
WRITE_TOOLS = ("edit", "write")
EXECUTE_TOOLS = ("bash", "powershell")
_PREVIEW_LIMIT = 16 * 1024 * 1024
_ORIGINAL_LIMIT = 2 * 1024 * 1024
_CONFIRM_ATTEMPTS = 3
_WRITE_CARDS = {
    "create": "agent.confirm.createFile",
    "overwrite": "agent.confirm.overwrite",
}
# Longest wait in line for a confirmation card: with its own card (10 minutes
# for the assistant) it stays within the worker's one-hour wait for a host call.
_QUEUE_WAIT_S = 40 * 60
_UNSETTLED = "The authorized folders or the target kept changing; the call was not run"
_SECOND_FILE = (
    "This task may change only one file; the task manager is handing it to the "
    "full executor"
)
_OPEN_FILTER = (
    "This file filter could also match files that hold keys. Leave glob out (those "
    "files are then skipped) or name the endings you need, such as *.py"
)


def admits_decided_call(task: AgentTask, attempt: str | None) -> bool:
    """A call decided for ``attempt`` may be registered now: the task still runs
    that attempt, possibly asking the user about another call meanwhile."""
    if attempt is None:
        return task.status == "running"
    return task.attempt_id == attempt and task.status in ("running", "waiting_input")


class AgentNativeToolChecks(AgentTaskScope, AgentNativeWriteRecords, AgentExternalStepChecks):
    """``host.native.check`` / ``host.native.settle`` of ``AgentService``."""

    approvals: StepApprovals
    _confirm_queue: deque[tuple[str, object]]

    # ----- user confirmation -------------------------------------------------

    def _wait_for_user(self, task_id: str) -> AgentTask:
        """The task as a new call finds it, once it no longer waits on the user.

        A call that comes while the user is asked about another (or answers the
        worker's question) waits for its turn instead of being refused; it is
        then checked as usual. Same limits as a confirmation waiting in line.
        Holds ``_cv``.
        """
        give_up = time.monotonic() + _QUEUE_WAIT_S
        task = self._task(task_id)
        attempt = task.attempt_id
        while (
            task.status == "waiting_input"
            and attempt is not None
            and task.attempt_id == attempt
            and not self._closing
            and time.monotonic() < give_up
        ):
            self._cv.wait(timeout=0.1)
            task = self._task(task_id)
        return task

    def _confirm_with_user(
        self, task_id: str, message_key: str, params: dict[str, str], question: str
    ) -> bool | None:
        """``True``/``False`` from the real user; ``None`` if no answer is possible.

        One card per task: a confirmation asked while another is shown (or the
        task waits on another question) waits in line and is asked once, in
        order, when the task runs again. Each card gets the profile's input
        time limit from when it is shown. A waiting confirmation gives up (no)
        when its task stops, moves to another attempt or the service closes,
        or after ``_QUEUE_WAIT_S`` in line, so a call is never decided after
        the worker stopped waiting for it.
        """
        ticket = (task_id, object())
        give_up = time.monotonic() + _QUEUE_WAIT_S
        with self._cv:
            self._confirm_queue.append(ticket)
            try:
                task = self._task(task_id)
                attempt = task.attempt_id
                while (
                    task.status != "running"
                    or next(t for t in self._confirm_queue if t[0] == task_id) is not ticket
                ):
                    if (
                        self._closing
                        or task.status not in ("running", "waiting_input")
                        or task.attempt_id != attempt
                        or time.monotonic() >= give_up
                    ):
                        return None
                    self._cv.wait(timeout=0.1)
                    task = self._task(task_id)
                try:
                    answer = self._request_input(
                        task_id,
                        AgentInputRequest(
                            input_request_id=_id("confirm"),
                            kind="confirmation",
                            question=question,
                            message_key=message_key,
                            message_params=params,
                        ),
                    )
                except AgentRequestError:
                    return None
                return answer.value is True
            finally:
                self._confirm_queue.remove(ticket)
                self._cv.notify_all()

    # ----- check -------------------------------------------------------------

    def _check_native_tool(
        self, task_id: str, check: AgentNativeToolCheck
    ) -> AgentNativeToolVerdict:
        def deny(reason: str) -> AgentNativeToolVerdict:
            return AgentNativeToolVerdict(call_id=check.call_id, allow=False, reason=reason)

        with self._cv:
            task = self._wait_for_user(task_id)
            profile = self._session_record(task.session_id)["profile"]
            allowed = profile.get("nativeTools")
            if not profile.get("toolGate") or task.status != "running" or self._closing:
                return deny("Task is not accepting tool calls")
            if allowed is not None and check.tool_name not in (*allowed, EXTERNAL_STEP_TOOL):
                return deny("This tool is not available to the task")
            if self._store.tool_call(task_id, native_call_id(check.call_id)):
                return deny("Tool call ID was already used")
            active = self._active_for(task_id)
            if active and (active.abort_error or active.escalation is not None):
                return deny("Task is not accepting tool calls")
            if active and check.process_id:
                active.process_ids.add(check.process_id)
        cwd = self._workspace(task.session_id)
        if check.tool_name in (*EXECUTE_TOOLS, *WRITE_TOOLS) and side_effects_blocked(profile):
            return deny(LEGACY_SIDE_EFFECT_REASON)
        if check.tool_name == EXTERNAL_STEP_TOOL:
            return self._check_external_step(task, check, deny)
        if check.tool_name in EXECUTE_TOOLS:
            return self._check_execute(task, check, cwd, deny)
        if check.tool_name in READ_TOOLS:
            return self._check_read(task, check, cwd, deny)
        if check.tool_name in WRITE_TOOLS:
            return self._check_write(task, check, profile, cwd, deny)
        return deny("This tool is not available to the task")

    def _begin(self, task: AgentTask, check: AgentNativeToolCheck, effect_kind: str) -> None:
        self._store.begin_tool(
            task.task_id,
            native_call_id(check.call_id),
            _fingerprint(check.to_wire()),
            check.tool_name,
            effect_kind,
            operation_id=native_operation(check),
        )

    def _admission_refused(self, task: AgentTask, check: AgentNativeToolCheck) -> str | None:
        """Why a call decided for ``task`` (as the check found it) may no longer
        be registered; under ``_cv``."""
        if not admits_decided_call(self._task(task.task_id), task.attempt_id) or self._closing:
            return "Task is not accepting tool calls"
        if self._store.tool_call(task.task_id, native_call_id(check.call_id)):
            return "Tool call ID was already used"
        return None

    def _bound_elsewhere(self, task: AgentTask, profile: dict, target: str) -> bool:
        """``quick`` already changes another file; hand the task over. Under ``_cv``."""
        if not profile.get("singleWriteTarget"):
            return False
        binding = self._store.get("binding", task.task_id)
        if binding is None or same_target(binding["target"], binding["identity"], target):
            return False
        self._request_escalation(task.task_id, "second_file", {"path": target})
        return True

    def _check_execute(self, task, check, cwd, deny) -> AgentNativeToolVerdict:
        command = check.arguments.get("command")
        if not isinstance(command, str) or not command.strip():
            return deny("Command is missing")
        if names_secret_file(command, (cwd,), check.tool_name):
            return deny(REFUSED)
        details = {"tool": check.tool_name, "command": command, "folder": cwd}
        if scripts := project_scripts(command, cwd):
            details["scripts"] = scripts
        for _ in range(_CONFIRM_ATTEMPTS):
            with self._cv, self._store.transaction():
                current, revision = self._authorization()
                scope = self._scope(task, current)
            step = approval_step(
                task,
                details,
                reads=is_reading_command(check.tool_name, command, scope=scope, folder=cwd),
                routine=is_routine_command(check.tool_name, command, scope=scope, folder=cwd),
            )
            if not self.approvals.covers(step) and not self._confirm_with_user(
                task.task_id,
                "agent.confirm.execute",
                {"tool": check.tool_name, "command": command[:2000]},
                f"Allow the agent to run this {check.tool_name} command?\n{command[:2000]}",
            ):
                return deny("The user did not allow this command")
            with self._tool_transaction(task, native_operation(check)) as blocked:
                refused = self._admission_refused(task, check) or blocked
                if refused is not None:
                    return deny(refused)
                if self._authorization()[1] != revision:
                    continue  # Folders were removed while the card waited: ask again.
                self._begin(task, check, "execute")
            return AgentNativeToolVerdict(call_id=check.call_id, allow=True)
        return deny(_UNSETTLED)

    def _check_read(self, task, check, cwd, deny) -> AgentNativeToolVerdict:
        raw = check.arguments.get("path")
        if raw is None and check.tool_name != "read":
            raw = "."
        target = canonical_path(raw, cwd)
        if target is None:
            return deny("The path could not be resolved safely")
        if not os.path.exists(target):
            return deny("The path does not exist")
        arguments = {**check.arguments, "path": target}
        if check.tool_name in ("read", "grep") and is_secret_path(target):
            return deny(REFUSED)
        if check.tool_name == "grep" and os.path.isdir(target):
            if arguments.get("glob") is None:
                arguments["glob"] = SEARCH_EXCLUSION
            elif filter_may_match_secrets(arguments["glob"]):
                return deny(_OPEN_FILTER)
        for _ in range(_CONFIRM_ATTEMPTS):
            with self._cv, self._store.transaction():
                current, revision = self._authorization()
                scope = self._scope(task, current)
                granted = self._granted(task, target, "read", revision) is not None
            links = False
            if check.tool_name in ("grep", "find") and os.path.isdir(target):
                links = links_leave_scope(target, scope)
            request = PermissionRequest("read", target, True, links_leave_scope=links)
            decision = decide_permission(scope, request)
            if decision.verdict == "deny":
                return deny("The path could not be resolved safely")
            asked = (
                decision.verdict == "confirm"
                and not granted
                and not self.approvals.covers(approval_step(task, {}, reads=True))
            )
            if asked and not self._confirm_with_user(
                task.task_id,
                "agent.confirm.readOutside",
                {"path": target, "tool": check.tool_name},
                f"Allow the agent to read outside its authorized folders?\n{target}",
            ):
                return deny("The user did not allow reading this path")
            with self._tool_transaction(task, native_operation(check)) as blocked:
                refused = self._admission_refused(task, check) or blocked
                if refused is not None:
                    return deny(refused)
                if self._authorization()[1] != revision:
                    continue  # Decided under folders that were removed since.
                if asked:
                    self._save_grant(task, target, "read", None, revision)
                self._begin(task, check, "read")
            return AgentNativeToolVerdict(
                call_id=check.call_id, allow=True, arguments=arguments
            )
        return deny(_UNSETTLED)

    def _created_by_chain(self, task: AgentTask, target: str) -> bool:
        root = task.root_task_id or task.task_id
        return any(
            op["rootTaskId"] == root
            and op["state"] == "applied"
            and not FileVersion.from_record(op["prior"]).exists
            and os.path.normcase(op["target"]) == os.path.normcase(target)
            for op in self._store.records("write_op")
        )

    def _check_write(self, task, check, profile, cwd, deny) -> AgentNativeToolVerdict:
        target = canonical_path(check.arguments.get("path"), cwd)
        if target is None or os.path.isdir(target):
            return deny("The path could not be resolved safely")
        if check.tool_name == "edit" and not os.path.isfile(target):
            return deny("The file does not exist")
        partial = check.tool_name == "edit"
        if partial and is_secret_path(target):
            return deny(REFUSED)  # The edit's result shows the lines around it.
        for _ in range(_CONFIRM_ATTEMPTS):
            with self._cv, self._store.transaction():
                if self._bound_elsewhere(task, profile, target):
                    return deny(_SECOND_FILE)
                current, revision = self._authorization()
                scope = self._scope(task, current)
                created = self._created_by_chain(task, target)
                grant = self._granted(task, target, "modify", revision)
            version = read_version(target)
            request = PermissionRequest(
                "write", target, version.exists, created_by_task=created
            )
            decision = decide_permission(scope, request)
            if decision.verdict == "deny":
                return deny("The path could not be resolved safely")
            if decision.verdict == "allow" and self.approvals.every_write_asks():
                reason = "overwrite" if version.exists else "create"
                decision = PermissionDecision("confirm", reason)
            approved = False
            if (
                decision.verdict == "confirm"
                and not (
                    grant and FileVersion.from_record(grant["version"]).same_content(version)
                )
                and not self.approvals.covers(
                    self._write_step(task, check, request, decision, partial)
                )
            ):
                version = self._confirm_write(task, target, version, decision.reason)
                if version is None:
                    return deny("The user did not allow changing this file")
                approved = True
            current_bytes = read_bytes(target, _PREVIEW_LIMIT) if version.exists else b""
            expected = (
                expected_after_edit(current_bytes, check.arguments.get("edits"))
                if check.tool_name == "edit"
                else expected_after_write(check.arguments.get("content"))
            )
            with self._tool_transaction(task, native_operation(check)) as blocked:
                refused = self._admission_refused(task, check) or blocked
                if refused is not None:
                    return deny(refused)
                if self._bound_elsewhere(task, profile, target):
                    return deny(_SECOND_FILE)  # Another call bound first.
                if self._authorization()[1] != revision or not read_version(
                    target
                ).same_content(version):
                    continue  # Folders removed or the file changed: decide again.
                if approved:
                    self._save_grant(task, target, "modify", version, revision)
                self._record_write(task, check, profile, target, version, expected)
            return AgentNativeToolVerdict(
                call_id=check.call_id,
                allow=True,
                arguments={**check.arguments, "path": target},
            )
        return deny(_UNSETTLED)

    @staticmethod
    def _write_step(task, check, request, decision, partial) -> ApprovalStep:
        """The write as the permission level judges it, with the text it puts in."""
        details = {
            "tool": check.tool_name,
            "path": request.target,
            "change": "passage" if partial else "whole file" if request.target_exists else "new file",
            "outsideAuthorizedFolders": decision.reason == "outside_scope",
            "text": str(check.arguments.get("edits" if partial else "content") or ""),
        }
        return approval_step(
            task,
            details,
            routine=partial and is_routine_edit(request, decision),
        )

    def _record_write(self, task, check, profile, target, version, expected) -> None:
        """Bind, keep the original and record the write ahead; inside a transaction."""
        root = task.root_task_id or task.task_id
        if profile.get("singleWriteTarget") and self._store.get("binding", task.task_id) is None:
            self._store.put(
                "binding",
                task.task_id,
                {"target": target, "identity": file_identity(target)},
            )
        original_key = _target_key(root, target)
        if self._store.get("original", original_key) is None:
            body = read_bytes(target, _ORIGINAL_LIMIT) if version.exists else b""
            self._store.put(
                "original",
                original_key,
                {
                    "rootTaskId": root,
                    "target": target,
                    "version": version.to_record(),
                    "content": (
                        base64.b64encode(body).decode("ascii") if body is not None else None
                    ),
                },
            )
        self._begin(task, check, "write")
        # Written ahead and committed before Pi is told it may write.
        self._store.put(
            "write_op",
            f"{task.task_id}:{check.call_id}",
            {
                "opId": _id("op"),
                "taskId": task.task_id,
                "rootTaskId": root,
                "attemptId": task.attempt_id,
                "callId": check.call_id,
                "tool": check.tool_name,
                "target": target,
                "identity": file_identity(target),
                "prior": version.to_record(),
                "expectedSha256": expected,
                "state": "pending",
                "actual": None,
                "processId": check.process_id,
            },
        )

    def _confirm_write(
        self, task: AgentTask, target: str, version: FileVersion, reason: str
    ) -> FileVersion | None:
        """Ask until the user approves the version the file still has, or refuses."""
        key = _WRITE_CARDS.get(reason, "agent.confirm.writeOutside")
        for _ in range(_CONFIRM_ATTEMPTS):
            if not self._confirm_with_user(
                task.task_id,
                key,
                {"path": target},
                f"Allow the agent to change this file?\n{target}",
            ):
                return None
            current = read_version(target)
            if current.same_content(version):
                return current
            version = current  # Changed while the user decided: ask again.
        return None
