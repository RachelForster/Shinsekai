"""The single Agent dispatch loop: start, supervise, cancel and settle attempts."""

from __future__ import annotations

import time
from dataclasses import dataclass, field

from core.agent.ipc import fault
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


@dataclass
class _Execution:
    task_id: str
    attempt_id: str
    started: float
    cancel_requested: float | None = None
    cancel_sent: bool = False
    start_sent: bool = False
    abort_error: AgentError | None = None
    process_ids: set[int] = field(default_factory=set)
    """Executor processes reported by the native tool gate (Pi children)."""
    escalation: dict | None = None
    extra_calls: int = 0
    extra_wall_ms: int = 0
    budget_due: bool = False


class AgentTaskDispatcher(AgentTaskRecords):
    """Runs queued tasks one at a time in the supervised worker process."""

    def _worker_keys_stale(self) -> bool:
        try:
            return bool(self.credentials_stale())
        except Exception:
            return True  # Unknown: a fresh worker reads (or rejects) the current keys.

    def _start_execution(self, execution: _Execution) -> None:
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
        if self._supervisor.process is not None and self._worker_keys_stale():
            # A key changed while this worker sat idle: the next one reads it anew.
            self._supervisor.stop()
        if self._supervisor.process is None:
            descriptor = self._supervisor.start()
            with self._cv:
                self._descriptor = descriptor
                self._worker_boot = _id("boot")
        with self._cv:
            task = self._task(execution.task_id)
            record = self._session_record(task.session_id)
            session = AgentSession.model_validate(record)
            tools = tuple(
                self.tools[name].definition
                for name in record["profile"]["toolNames"]
                if name in self.tools
            )
            if len(tools) != len(record["profile"]["toolNames"]):
                raise fault(
                    "CAPABILITY_UNSUPPORTED",
                    "A snapshotted host tool is no longer registered",
                )
            profile = record["profile"]
            native_tools = profile.get("nativeTools")
            caps = self._descriptor.capabilities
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
                and record["workerBoot"] != self._worker_boot
                and not caps.native_session_resume
            ):
                raise fault(
                    "SESSION_RESUME_UNAVAILABLE",
                    "Create a new session to continue with the previous results",
                )
        peer = self._supervisor.peer
        if task.session_id not in self._supervisor.opened_sessions:
            response = peer.request(
                "session.open",
                AgentSessionConfig.model_validate(session.to_wire()).to_wire(),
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
                    {**record, "workerBoot": self._worker_boot},
                )
                self._supervisor.opened_sessions.add(task.session_id)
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

    def _dispatch(self) -> None:
        try:
            while True:
                action = None
                with self._cv:
                    if self._closing and self._active is None and not self._inflight:
                        return
                    active = self._active
                    if active:
                        task = self._task(active.task_id)
                        peer, process = self._supervisor.peer, self._supervisor.process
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
                    elif self._supervisor.process and (
                        self._supervisor.process.poll() is not None
                        or self._supervisor.peer.failure
                    ):
                        action = ("stop_idle", None, None)
                    elif self._session_closes and self._supervisor.peer:
                        action = ("close_session", self._session_closes.pop(), None)
                    elif (
                        not self._inflight
                        and not self._closing
                        and not self.queue_paused
                    ):
                        waiting = [t for t in self._tasks() if t.status == "queued"]
                        # A handoff continues the same job before unrelated work.
                        queued = next(
                            (t for t in waiting if t.parent_task_id),
                            waiting[0] if waiting else None,
                        )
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
                                self._active = active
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
                    if kind == "stop_idle":
                        self._supervisor.stop(force=True)
                        continue
                    if kind == "close_session":
                        self._supervisor.peer.request(
                            "session.close", {"sessionId": active}
                        )
                        self._supervisor.opened_sessions.discard(active)
                        continue
                    if kind == "escalate":
                        self._hand_off(active)
                    elif kind == "start":
                        self._start_execution(active)
                    elif kind == "cancel":
                        self._supervisor.peer.request(
                            "task.cancel", {"attemptId": active.attempt_id}, timeout=1
                        )
                    else:
                        self._supervisor.stop(force=True)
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
                    if kind in ("stop_idle", "close_session"):
                        self._supervisor.stop(force=True)
                        continue
                    if error.code in ("WORKER_LOST", "PROTOCOL_MISMATCH") or (
                        self._supervisor.peer and self._supervisor.peer.failure
                    ):
                        self._supervisor.stop(force=True)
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
                if self._active:
                    with self._store.transaction():
                        self._finish(
                            self._task(self._active.task_id),
                            AgentTaskCompletion(
                                status="interrupted", error=self._fatal_error
                            ),
                        )
                self._cv.notify_all()
        finally:
            self._supervisor.stop()
