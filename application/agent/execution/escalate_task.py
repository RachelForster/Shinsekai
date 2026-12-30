"""Quick-to-deep escalation: stop the old executor, verify its writes, hand over.

The successor is a new task in the full-executor profile with ``parentTaskId``
and ``rootTaskId`` (plan 15 item 17: a task's tool-call log, limits, session
and Pi model binding are per task, so the same record cannot switch profile).
The old task ends ``interrupted`` with ``ESCALATED`` and ``escalatedTo``.

Order of the handoff:

1. stop the worker and confirm that it and every recorded Pi process exited;
   otherwise no successor starts (``HANDOFF_BLOCKED``);
2. classify every open write from the file content (applied / not applied /
   unknown) and record the outcome;
3. build the checkpoint from the actual file content, not from the log;
4. queue the successor; if any write is unknown it waits for the user instead.
"""

from __future__ import annotations

import json
import re
import time
from datetime import timedelta

from sdk.agent import (
    AgentError,
    AgentInputRequest,
    AgentSession,
    AgentTask,
    AgentTaskCompletion,
    AgentTextContext,
)
from sdk.host.process_platform import is_pid_alive
from application.agent.execution.build_handoff_checkpoint import build_checkpoint
from application.agent.execution.record_task_events import AgentTaskRecords, _id, _now

ESCALATE_MARKER = re.compile(r"^ESCALATE:[ \t]*(.{1,500})$")
_EXIT_WAIT_SECONDS = 3.0
_HOLD_DAYS = 7


def escalation_marker(summary: str | None) -> str | None:
    """Reason given on the last non-empty line as ``ESCALATE: <reason>``."""
    lines = [line.strip() for line in (summary or "").splitlines() if line.strip()]
    match = ESCALATE_MARKER.match(lines[-1]) if lines else None
    return match.group(1).strip() if match else None


class AgentTaskEscalation(AgentTaskRecords):
    _process_alive = staticmethod(is_pid_alive)

    def _can_escalate(self, task: AgentTask) -> bool:
        """Once only: a task that is itself a handoff never escalates again."""
        profile = self._session_record(task.session_id)["profile"]
        return (
            profile.get("escalateTo") in self.profiles
            and task.parent_task_id is None
            and task.escalated_to is None
        )

    def _request_escalation(self, task_id: str, reason: str, details: dict | None = None) -> None:
        active = self._active_for(task_id)
        if active is not None and active.escalation is None:
            active.escalation = {"reason": reason, **(details or {})}
            self._cv.notify_all()

    def _declares_escalation(self, task: AgentTask, completion) -> bool:
        if completion.status != "succeeded" or completion.result is None:
            return False
        reason = escalation_marker(completion.result.summary)
        active = self._active_for(task.task_id)
        if (
            reason is None
            or active is None
            or active.task_id != task.task_id
            or not self._can_escalate(task)
        ):
            return False
        self._request_escalation(task.task_id, "declared", {"detail": reason})
        return True

    def _executors_exited(self, worker, process_ids: set[int]) -> bool:
        deadline = time.monotonic() + _EXIT_WAIT_SECONDS
        while True:
            alive = (worker is not None and worker.poll() is None) or any(
                self._process_alive(pid) for pid in process_ids
            )
            if not alive:
                return True
            if time.monotonic() >= deadline:
                return False
            time.sleep(0.05)

    def _hand_off(self, active, supervisor) -> None:
        """Dispatcher thread only; replaces finishing the escalated attempt."""
        worker = supervisor.process
        try:
            supervisor.stop(force=True)
        except Exception:
            pass  # Exit is confirmed below; a failed stop blocks the handoff.
        exited = self._executors_exited(worker, set(active.process_ids))
        with self._cv, self._store.transaction():
            task = self._task(active.task_id)
            if task.status.is_terminal:
                return
            reason = dict(active.escalation or {"reason": "worker_lost"})
            checks = self._settle_open_writes(task)
            if task.status == "cancelling":
                self._finish(task, AgentTaskCompletion(status="cancelled"))
                return
            if not exited:
                self._finish(
                    task,
                    AgentTaskCompletion(
                        status="interrupted",
                        error=AgentError(
                            code="HANDOFF_BLOCKED",
                            message="The previous executor did not exit; no new attempt was started",
                            details={"reason": reason},
                        ),
                    ),
                )
                return
            child = self._create_successor(task, reason, checks)
            task = self._update(task, escalatedTo=child.task_id)
            self._finish(
                task,
                AgentTaskCompletion(
                    status="interrupted",
                    error=AgentError(
                        code="ESCALATED",
                        message="The task was handed to the full executor",
                        details={"childTaskId": child.task_id, "reason": reason},
                    ),
                ),
            )

    def _create_successor(self, task: AgentTask, reason: dict, checks: list[dict]) -> AgentTask:
        record = self._session_record(task.session_id)
        parent_session = AgentSession.model_validate(record)
        profile = self.profiles[record["profile"]["escalateTo"]]
        session = AgentSession(
            session_id=_id("as"),
            backend_id=parent_session.backend_id,
            backend_version=parent_session.backend_version,
            profile_id=profile.profile_id,
            model_ref=self.model_refs.get(profile.profile_id, parent_session.model_ref),
            executor_id=parent_session.executor_id,
            executor_model=parent_session.executor_model,
            reasoning_effort=parent_session.reasoning_effort,
            project_dir=parent_session.project_dir,
            project_identity=parent_session.project_identity,
            system_policy_ref=profile.system_policy_ref,
            skill_refs=profile.skill_refs,
            owner=parent_session.owner,
            created_at=_now(),
        )
        self._store.put(
            "session",
            session.session_id,
            {
                **session.to_wire(),
                "closed": False,
                "profile": profile.to_record(),
                "workerBoot": None,
            },
        )
        root = task.root_task_id or task.task_id
        operations = [
            op for op in self._store.records("write_op") if op["rootTaskId"] == root
        ]
        checkpoint = build_checkpoint(
            task,
            reason=reason,
            messages=[
                event["payload"].get("text", "")
                for event in self._store.read_events(task.task_id, 0, 1000)
                if event["type"] == "message.completed"
            ],
            operations=operations,
            originals=[
                value
                for value in self._store.records("original")
                if value["rootTaskId"] == root
            ],
            checks=checks,
        )
        child = AgentTask(
            request_id=_id("handoff"),
            session_id=session.session_id,
            origin=task.origin,
            input=task.input,
            context=(
                *task.context,
                AgentTextContext(
                    text=json.dumps(checkpoint, ensure_ascii=False),
                    source="host:handoff",
                    purpose="checkpoint",
                ),
            ),
            limits=profile.limits,
            lifetime=task.lifetime,
            task_id=_id("at"),
            status="queued",
            created_at=_now(),
            updated_at=_now(),
            parent_task_id=task.task_id,
            root_task_id=root,
        )
        self._store.put("task", child.task_id, child.to_wire())
        self._append(child, "task.status", {"status": "queued"})
        # An error already settled as unknown will not be in the final pending checks.
        unknown = [op for op in operations if op["state"] == "unknown"]
        if unknown:
            self._hold_for_review(child, unknown)
        self._cv.notify_all()
        return self._task(child.task_id)

    def _hold_for_review(self, child: AgentTask, unknown: list[dict]) -> None:
        """Pause the successor until the user checked the files; never retry blindly."""
        paths = "\n".join(dict.fromkeys(check["target"] for check in unknown))
        request = AgentInputRequest(
            input_request_id=_id("review"),
            kind="confirmation",
            question=(
                "The previous attempt may or may not have changed these files. "
                "Check them, then continue?\n" + paths
            ),
            expires_at=_now() + timedelta(days=_HOLD_DAYS),
            message_key="agent.handoff.reviewUnknown",
            message_params={"paths": paths},
        )
        self._await_input(
            child, request, hold=True, message="Waiting for the user to check the files"
        )


__all__ = ["AgentTaskEscalation", "ESCALATE_MARKER", "escalation_marker"]
