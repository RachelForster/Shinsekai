"""Dispatch one attempt per isolated worker slot and settle it with the shared store."""

from __future__ import annotations

import time

from core.agent.ipc import fault
from core.agent.project import verify_project
from core.agent.external_agents import PLAN_TOOL
from sdk.agent import (
    AgentError,
    AgentRequestError,
    AgentSession,
    AgentSessionConfig,
    AgentTaskCompletion,
    AgentTaskExecution,
    AgentTaskRequest,
)
from application.agent.execution.record_task_events import AgentTaskRecords, _id
from application.agent.execution.worker_slot import WorkerSlot, _Execution, next_task


class AgentTaskDispatcher(AgentTaskRecords):
    """Each dispatcher owns its worker. All queue decisions use the same lock."""

    def _worker_keys_stale(self) -> bool:
        try:
            return bool(self.credentials_stale())
        except Exception:
            return True  # Unknown: a fresh worker reads (or rejects) the current keys.

    def _start_execution(self, slot: WorkerSlot, execution: _Execution) -> None:
        with self._cv:
            task = self._task(execution.task_id)
            record = self._session_record(task.session_id)
            if (record["backendId"], record["backendVersion"]) != (
                self.backend_config.backend_id,
                self.backend_config.backend_version,
            ):
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Recovered task belongs to a different backend",
                )
        session = AgentSession.model_validate(record)
        if session.project_dir or session.project_identity:
            verify_project(session, self.authorized_roots())
        registry = self.executor_registry
        program = registry.resolve(session) if registry else None
        route = program.reference if program else None
        if slot.supervisor.process is not None and (
            route != slot.route
            or (not program and self._worker_keys_stale())
        ):
            slot.supervisor.stop()
        if slot.supervisor.process is None:
            config = self.backend_config
            if program:
                config = program.worker_config(config)
            elif registry:
                try:
                    config = registry.builtin_config(config, lambda: execution.cancel_requested is not None)
                except AgentRequestError:
                    if execution.cancel_requested is None:
                        raise
            if execution.cancel_requested is not None:
                with self._cv, self._store.transaction():
                    self._finish(self._task(execution.task_id), AgentTaskCompletion(status="cancelled"))
                return
            if slot is not self._slots[0]:
                slot.supervisor.command = self._supervisor.command
            descriptor = slot.supervisor.start(config)
            if registry and descriptor.executor_id != (program.kind if program else "builtin"):
                raise fault("PROTOCOL_MISMATCH", "Unexpected executor in worker handshake")
            with self._cv:
                slot.route = route
                slot.descriptor = descriptor
                if slot is self._slots[0]:
                    self._descriptor = descriptor
                slot.boot = _id("boot")
                execution.started = time.monotonic()
        with self._cv:
            task = self._task(execution.task_id)
            record = self._session_record(task.session_id)
            names = record["profile"]["toolNames"]
            if program and session.executor_id is None:
                # Older snapshots offered all host tools to external programs.
                names = [name for name in names if name == PLAN_TOOL]
            tools = tuple(
                self.tools[name].definition
                for name in names
                if name in self.tools
            )
            if len(tools) != len(names):
                raise fault(
                    "CAPABILITY_UNSUPPORTED",
                    "A snapshotted host tool is no longer registered",
                )
            profile = record["profile"]
            native_tools = profile.get("nativeTools")
            caps = slot.descriptor.capabilities
            if program and (not profile.get("toolGate") or not caps.native_permission_scope):
                raise fault("CAPABILITY_UNSUPPORTED", "Native permission checks are required")
            if caps.host_tool_names is not None and not set(names).issubset(caps.host_tool_names):
                raise fault("CAPABILITY_UNSUPPORTED", "Executor cannot use these host tools")
            if tools and (not caps.host_tools or not caps.tool_policy_enforcement):
                raise fault(
                    "CAPABILITY_UNSUPPORTED",
                    "Backend cannot enforce the host tool policy",
                )
            if task.limits.max_tokens is not None and not caps.token_limit:
                raise fault(
                    "CAPABILITY_UNSUPPORTED", "Backend cannot enforce a token limit"
                )
            if (
                record["workerBoot"]
                and record["workerBoot"] != slot.boot
                and not caps.native_session_resume
            ):
                raise fault(
                    "SESSION_RESUME_UNAVAILABLE",
                    "Create a new session to continue with the previous results",
                )
        peer = slot.supervisor.peer
        if task.continue_from and task.session_id in slot.supervisor.opened_sessions:
            # Re-read the binding and native state even if the old worker stayed alive.
            peer.request("session.close", {"sessionId": task.session_id})
            slot.supervisor.opened_sessions.discard(task.session_id)
        if task.session_id not in slot.supervisor.opened_sessions:
            opening = AgentSessionConfig.model_validate(session.to_wire()).to_wire()
            if task.continue_from:
                opening["requireResume"] = True
            response = peer.request(
                "session.open",
                opening,
            )
            if (
                not isinstance(response, dict)
                or response.get("sessionId") != task.session_id
            ):
                raise fault("PROTOCOL_MISMATCH", "Worker opened a different session")
            with self._cv, self._store.transaction():
                self._store.put(
                    "session",
                    task.session_id,
                    {**record, "workerBoot": slot.boot},
                )
                slot.supervisor.opened_sessions.add(task.session_id)
        with self._cv:
            task = self._task(execution.task_id)
            if task.status == "cancelling":
                with self._store.transaction():
                    self._finish(task, AgentTaskCompletion(status="cancelled"))
                return
        request = AgentTaskRequest.model_validate(
            {
                key: value
                for key, value in task.to_wire().items()
                if key
                in {
                    field.alias or name
                    for name, field in AgentTaskRequest.model_fields.items()
                }
            }
        )
        if session.project_dir or session.project_identity:
            verify_project(session, self.authorized_roots())
        execution.session = session
        execution.start_sent = True
        response = peer.request(
            "task.start",
            AgentTaskExecution(
                task_id=task.task_id,
                attempt_id=execution.attempt_id,
                request=request,
                tools=tools,
                native_tools=tuple(native_tools) if native_tools is not None else None,
                tool_gate=bool(profile.get("toolGate")),
            ).to_wire(),
        )
        if not isinstance(response, dict) or response.get("accepted") is not True:
            raise fault("PROTOCOL_MISMATCH", "Worker did not accept the task")

    def _dispatch(self, slot: WorkerSlot) -> None:
        try:
            while True:
                action = None
                with self._cv:
                    if self._closing and slot.active is None and not self._inflight:
                        return
                    active = slot.active
                    if active:
                        task = self._task(active.task_id)
                        peer, process = slot.supervisor.peer, slot.supervisor.process
                        error = peer.failure.error if peer and peer.failure else None
                        error = error or active.abort_error
                        if (
                            task.origin.kind == "roleplay"
                            and task.lifetime == "origin-bound"
                            and not self.origin_valid(task.origin)
                            and task.status != "cancelling"
                        ):
                            with self._store.transaction():
                                task = self._status(
                                    task,
                                    "cancelling",
                                    "Roleplay origin is no longer valid",
                                )
                            active.cancel_requested = time.monotonic()
                        if process and process.poll() is not None:
                            error = error or AgentError(
                                code="WORKER_LOST", message="Agent worker exited"
                            )
                        elapsed = (time.monotonic() - active.started) * 1000
                        error = error or self._wall_time_error(task, active, elapsed)
                        lost = error is not None and error.code == "WORKER_LOST"
                        if (
                            lost
                            and task.status != "cancelling"
                            and self._can_escalate(task)
                        ):
                            active.escalation = active.escalation or {
                                "reason": "worker_lost"
                            }
                        if active.escalation and task.status != "cancelling":
                            action = ("escalate", active, None)
                        elif error:
                            action = ("interrupt", active, error)
                        elif task.status == "cancelling":
                            if not active.cancel_sent:
                                active.cancel_sent = True
                                active.cancel_requested = (
                                    active.cancel_requested or time.monotonic()
                                )
                                action = ("cancel", active, None)
                            elif (
                                time.monotonic() - active.cancel_requested
                                >= self.cancel_grace_seconds
                            ):
                                action = ("cancel_timeout", active, None)
                    elif slot.supervisor.process and (
                        slot.supervisor.process.poll() is not None
                        or slot.supervisor.peer.failure
                    ):
                        action = ("stop_idle", None, None)
                    elif slot is not self._slots[0] and slot.supervisor.process:
                        action = ("release", None, None)
                    elif slot is self._slots[0] and self._session_closes and slot.supervisor.peer:
                        action = ("close_session", self._session_closes.pop(), None)
                    elif not self._closing and not self.queue_paused and not self._fatal_error:
                        queued = next_task(self, slot)
                        if queued:
                            with self._store.transaction():
                                if (
                                    queued.origin.kind == "roleplay"
                                    and queued.lifetime == "origin-bound"
                                    and not self.origin_valid(queued.origin)
                                ):
                                    self._finish(
                                        queued, AgentTaskCompletion(status="cancelled")
                                    )
                                    continue
                                active = _Execution(
                                    queued.task_id, _id("attempt"), time.monotonic()
                                )
                                slot.active = active
                                queued = self._update(
                                    queued, attemptId=active.attempt_id
                                )
                                self._status(queued, "running")
                            action = ("start", active, None)
                    if action is None:
                        self._cv.wait(timeout=0.03)
                        continue
                kind, active, error = action
                try:
                    if kind == "release":
                        slot.supervisor.stop()
                        continue
                    if kind == "stop_idle":
                        slot.supervisor.stop(force=True)
                        continue
                    if kind == "close_session":
                        slot.supervisor.peer.request(
                            "session.close", {"sessionId": active}
                        )
                        slot.supervisor.opened_sessions.discard(active)
                        continue
                    if kind == "escalate":
                        self._hand_off(active, slot.supervisor)
                    elif kind == "start":
                        self._start_execution(slot, active)
                    elif kind == "cancel":
                        slot.supervisor.peer.request(
                            "task.cancel", {"attemptId": active.attempt_id}, timeout=1
                        )
                    else:
                        slot.supervisor.stop(force=True)
                        with self._cv, self._store.transaction():
                            task = self._task(active.task_id)
                            unsettled = any(
                                key[0] == active.task_id for key in self._inflight
                            )
                            if kind == "cancel_timeout" and not unsettled:
                                self._finish(
                                    task, AgentTaskCompletion(status="cancelled")
                                )
                            else:
                                self._finish(
                                    task,
                                    AgentTaskCompletion(
                                        status="interrupted",
                                        error=error
                                        or AgentError(
                                            code="WORKER_LOST",
                                            message="Host operation did not settle before cancellation",
                                        ),
                                    ),
                                )
                except Exception as exc:
                    error = (
                        exc.error
                        if isinstance(exc, AgentRequestError)
                        else AgentError(
                            code="BACKEND_UNAVAILABLE",
                            message="Unable to execute the Agent task",
                        )
                    )
                    if kind in ("stop_idle", "close_session", "release"):
                        slot.supervisor.stop(force=True)
                        continue
                    if error.code in ("WORKER_LOST", "PROTOCOL_MISMATCH") or (
                        slot.supervisor.peer and slot.supervisor.peer.failure
                    ):
                        slot.supervisor.stop(force=True)
                    with self._cv, self._store.transaction():
                        task = self._task(active.task_id)
                        unsettled = any(
                            key[0] == active.task_id for key in self._inflight
                        )
                        uncertain_start = active.start_sent and error.code in (
                            "WORKER_LOST",
                            "PROTOCOL_MISMATCH",
                        )
                        self._finish(
                            task,
                            AgentTaskCompletion(
                                status=(
                                    "interrupted"
                                    if kind != "start" or unsettled or uncertain_start
                                    else "failed"
                                ),
                                error=error,
                            ),
                        )
        except Exception:
            with self._cv:
                self._fatal_error = AgentError(
                    code="BACKEND_UNAVAILABLE",
                    message="Agent task dispatcher stopped unexpectedly",
                )
                if slot.active:
                    with self._store.transaction():
                        self._finish(
                            self._task(slot.active.task_id),
                            AgentTaskCompletion(
                                status="interrupted", error=self._fatal_error
                            ),
                        )
                self._cv.notify_all()
        finally:
            slot.supervisor.stop()
