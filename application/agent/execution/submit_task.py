"""Agent session creation, task admission into the queue and cancellation."""

from __future__ import annotations

import time

from core.agent.ipc import fault
from sdk.agent import (
    AgentCancellationReceipt,
    AgentLimits,
    AgentSession,
    AgentSessionRequest,
    AgentTask,
    AgentTaskCompletion,
    AgentTaskReceipt,
    AgentTaskRequest,
)
from application.agent.execution.record_task_events import (
    AgentTaskRecords,
    _caller,
    _fingerprint,
    _id,
    _now,
)


class AgentTaskSubmission(AgentTaskRecords):
    """Caller-facing session, submit and cancel operations of ``AgentService``."""

    def create_session(self, client, request: AgentSessionRequest) -> AgentSession:
        with self._cv, self._store.transaction():
            self._ensure_open()
            if request.profile_id not in client.profile_ids:
                raise fault(
                    "AUTH_REQUIRED", "Agent profile is not allowed for this caller"
                )
            if request.backend_id != self.backend_config.backend_id:
                raise fault("BACKEND_UNAVAILABLE", "Requested backend is not active")
            profile = self.profiles[request.profile_id]
            session = AgentSession(
                session_id=_id("as"),
                backend_id=request.backend_id,
                backend_version=self.backend_config.backend_version,
                profile_id=request.profile_id,
                model_ref=request.model_ref,
                system_policy_ref=profile.system_policy_ref,
                skill_refs=profile.skill_refs,
                owner=client.origin,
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
            return session

    def submit_task(self, client, request: AgentTaskRequest) -> AgentTaskReceipt:
        # Deep snapshot before hashing and enqueueing arbitrary JSON context.
        request = AgentTaskRequest.model_validate_json(request.model_dump_json())
        with self._cv, self._store.transaction():
            self._ensure_open()
            if request.origin != client.origin:
                raise fault(
                    "AUTH_REQUIRED", "Task origin does not match the bound caller"
                )
            fingerprint = _fingerprint(request.to_wire())
            previous = self._store.find_request(
                _caller(client.origin), request.request_id
            )
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise fault(
                        "IDEMPOTENCY_CONFLICT",
                        "Request ID was reused with different content",
                    )
                task = self._authorize_task(previous["task_id"], client)
                return AgentTaskReceipt(task_id=task.task_id, status=task.status)
            record = self._session_record(request.session_id)
            session = AgentSession.model_validate(record)
            if record["closed"]:
                raise fault("INVALID_REQUEST", "Agent session is closed")
            if (
                not self._visible(session.owner, client)
                or session.profile_id not in client.profile_ids
            ):
                raise fault(
                    "AUTH_REQUIRED", "Agent session is not accessible to this caller"
                )
            if (session.backend_id, session.backend_version) != (
                self.backend_config.backend_id,
                self.backend_config.backend_version,
            ):
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Session belongs to a different backend version",
                )
            if request.origin.kind == "roleplay" and (
                request.lifetime != "origin-bound"
                or not self.origin_valid(request.origin)
            ):
                raise fault(
                    "AUTH_REQUIRED",
                    "Roleplay origin is invalid or attempted to detach its task",
                )
            queued = [task for task in self._tasks() if task.status == "queued"]
            if (
                len(queued) >= self.max_queued
                or sum(
                    _caller(task.origin) == _caller(client.origin) for task in queued
                )
                >= record["profile"]["maxQueuedPerCaller"]
            ):
                raise fault("LIMIT_EXCEEDED", "Agent task queue is full")
            profile = self.profiles[session.profile_id]
            bounds = (
                profile.limits
                if profile.use_current_limits
                else AgentLimits.model_validate(record["profile"]["limits"])
            )
            limits = {}
            for name in AgentLimits.model_fields:
                values = [
                    value
                    for value in (getattr(bounds, name), getattr(request.limits, name))
                    if value is not None
                ]
                limits[name] = min(values) if values else None
            task = AgentTask(
                **{**request.model_dump(), "limits": AgentLimits(**limits)},
                task_id=_id("at"),
                status="queued",
                created_at=_now(),
                updated_at=_now(),
            )
            self._store.put("task", task.task_id, task.to_wire())
            self._store.save_request(
                _caller(client.origin), request.request_id, fingerprint, task.task_id
            )
            self._append(task, "task.status", {"status": "queued"})
            self._cv.notify_all()
            return AgentTaskReceipt(task_id=task.task_id)

    def cancel_task(
        self, client, task_id: str, reason: str
    ) -> AgentCancellationReceipt:
        with self._cv, self._store.transaction():
            task = self._authorize_task(task_id, client)
            if task.status.is_terminal:
                return AgentCancellationReceipt(task=task, accepted=False)
            held = task.status == "waiting_input" and task.attempt_id is None
            if task.status == "queued" or held:
                self._finish(task, AgentTaskCompletion(status="cancelled"))
            elif task.status != "cancelling":
                self._status(task, "cancelling", reason)
                if self._active and self._active.task_id == task_id:
                    self._active.cancel_requested = time.monotonic()
            self._cv.notify_all()
            return AgentCancellationReceipt(task=self._task(task_id), accepted=True)
