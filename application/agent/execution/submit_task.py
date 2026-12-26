"""Agent session creation, task admission into the queue and cancellation."""

from __future__ import annotations

from core.agent.ipc import fault
from core.agent.project import bind_project, verify_project
from core.agent.external_agents import PLAN_TOOL, PROVIDER_DEFAULT
from sdk.agent import (
    AgentCancellationReceipt,
    AgentLimits,
    AgentSession,
    AgentSessionRequest,
    AgentTask,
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
            project = identity = None
            if request.project_dir is not None:
                if not profile.tool_gate or request.profile_id not in ("quick", "deep"):
                    raise fault("CAPABILITY_UNSUPPORTED", "A gated task profile is required for projects")
                project, identity = bind_project(request.project_dir, self.authorized_roots())
            snapshot = profile.to_record()
            binding = None
            external = request.executor_id not in (None, "builtin")
            if external:
                if not self.executor_registry or request.profile_id != "deep" or not profile.tool_gate:
                    raise fault("CAPABILITY_UNSUPPORTED", "A gated external task profile is required")
                if request.model_ref != PROVIDER_DEFAULT:
                    raise fault("INVALID_REQUEST", "The external program manages its own model")
                binding = self.executor_registry.bind(request.executor_id)
                snapshot["toolNames"] = [name for name in profile.tool_names if name == PLAN_TOOL]
            elif self.executor_registry and request.model_ref != self.model_refs.get(request.profile_id):
                raise fault("SESSION_BACKEND_MISMATCH", "Unknown built-in model binding")
            choice = self.executor_registry.defaults(request.executor_id or "builtin") if self.executor_registry else None
            session = AgentSession(
                session_id=_id("as"),
                executor_model=choice.model or None if choice else None,
                reasoning_effort=choice.effort or None if choice else None,
                backend_id=request.backend_id,
                backend_version=self.backend_config.backend_version,
                profile_id=request.profile_id,
                model_ref=request.model_ref,
                project_dir=project,
                project_identity=identity,
                executor_id=request.executor_id or ("builtin" if self.executor_registry else None),
                executor_ref=binding.reference if binding else None,
                system_policy_ref="agent:external" if external else profile.system_policy_ref,
                skill_refs=() if external else profile.skill_refs,
                owner=client.origin,
                created_at=_now(),
            )
            self._store.put(
                "session",
                session.session_id,
                {
                    **session.to_wire(),
                    "closed": False,
                    "profile": snapshot,
                    "workerBoot": None,
                },
            )
            return session

    def _check_continuation(self, client, request, session, tasks) -> None:
        """Only the owning chat may append to the most recent settled attempt."""
        source = self._authorize_task(request.continue_from, client)
        if (client.origin.kind != "roleplay" or source.lifetime != "origin-bound"
                or source.session_id != session.session_id or source.escalated_to):
            raise fault("AUTH_REQUIRED", "The previous task is not bound to this chat session")
        same = [item for item in tasks if item.session_id == session.session_id]
        if any(not item.status.is_terminal for item in same):
            raise fault("SESSION_BUSY", "The previous task is still active")
        if not same or same[-1].task_id != source.task_id:
            raise fault("SESSION_BACKEND_MISMATCH", "Continue from the most recent task in this session")
        if source.status != "succeeded" or any(
            effect.state == "unknown" for effect in (source.result.effects if source.result else ())
        ):
            raise fault("SESSION_RESUME_UNAVAILABLE", "Review the previous outcome before starting new work")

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
            if session.project_dir or session.project_identity:
                verify_project(session, self.authorized_roots())
            tasks = self._tasks()
            if request.continue_from:
                self._check_continuation(client, request, session, tasks)
            queued = [task for task in tasks if task.status == "queued"]
            if self.executor_registry:
                self.executor_registry.resolve(session)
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
            self._cancel(task, reason)
            self._cv.notify_all()
            return AgentCancellationReceipt(task=self._task(task_id), accepted=True)
