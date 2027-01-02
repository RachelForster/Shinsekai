"""Agent task records, state transitions and the append-only task event log."""

from __future__ import annotations

import hashlib
import time
import uuid
from datetime import datetime, timezone

from core.agent.ipc import fault
from core.agent.storage import encode
from sdk.agent import (
    AgentArtifact,
    AgentBackendEvent,
    AgentEffect,
    AgentError,
    AgentEvent,
    AgentEventPage,
    AgentEventType,
    AgentHostToolResult,
    AgentInputRequest,
    AgentOrigin,
    AgentRequestError,
    AgentResult,
    AgentTask,
    AgentTaskCompletion,
    AgentTaskStatus,
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex}"


def _fingerprint(value: dict) -> str:
    return hashlib.sha256(encode(value).encode("utf-8")).hexdigest()


def _caller(origin: AgentOrigin) -> str:
    return encode({"kind": origin.kind, "callerId": origin.caller_id})


def _validate_page(limit: int) -> None:
    if type(limit) is not int or not 1 <= limit <= 1000:
        raise fault("INVALID_REQUEST", "Page size must be between 1 and 1000")


class AgentTaskRecords:
    """Task snapshots, visibility checks, state changes and event appends.

    Shared base of the ``AgentService`` parts. The lock, store, active execution
    and other state used here are created by ``AgentService.__init__``.
    """

    def _ensure_open(self) -> None:
        if self._fatal_error:
            raise AgentRequestError(self._fatal_error)
        if self._closing or self._closed:
            raise fault("BACKEND_UNAVAILABLE", "Agent service is closing or closed")

    def _tasks(self) -> list[AgentTask]:
        return [
            AgentTask.model_validate(value) for value in self._store.records("task")
        ]

    def _task(self, task_id: str) -> AgentTask:
        value = self._store.get("task", task_id)
        if value is None:
            raise fault("INVALID_REQUEST", "Agent task was not found")
        return AgentTask.model_validate(value)

    def _session_record(self, session_id: str) -> dict:
        value = self._store.get("session", session_id)
        if value is None:
            raise fault("INVALID_REQUEST", "Agent session was not found")
        return value

    def _visible(self, owner: AgentOrigin, client) -> bool:
        if client.administrator:
            return True
        if client.origin.kind == "roleplay" and not self.origin_valid(client.origin):
            return False
        if _caller(owner) != _caller(client.origin):
            return False
        if owner.kind == "roleplay":
            return all(
                getattr(owner, key) == getattr(client.origin, key)
                for key in (
                    "conversation_id",
                    "branch_id",
                    "chat_instance_id",
                    "context_epoch",
                )
            )
        return True

    def _authorize_task(self, task_id: str, client) -> AgentTask:
        task = self._task(task_id)
        if not self._visible(task.origin, client):
            raise fault("AUTH_REQUIRED", "Agent task is not accessible to this caller")
        return task

    def _append(self, task: AgentTask, kind: str, payload: dict) -> None:
        self._store.append_event(
            task.task_id,
            {
                "schemaVersion": 1,
                "taskId": task.task_id,
                "timestamp": _now().isoformat(),
                "type": kind,
                "payload": payload,
            },
        )

    def _update(self, task: AgentTask, **changes) -> AgentTask:
        value = {**task.to_wire(), **changes, "updatedAt": _now().isoformat()}
        result = AgentTask.model_validate(value)
        self._store.put("task", task.task_id, result.to_wire())
        return result

    def _slot_for(self, task_id: str):
        return next((s for s in self._slots if s.active and s.active.task_id == task_id), None)

    def _active_for(self, task_id: str):
        slot = self._slot_for(task_id)
        return slot.active if slot else None

    def _status(
        self, task: AgentTask, status: AgentTaskStatus | str, message: str = ""
    ) -> AgentTask:
        active = self._active_for(task.task_id)
        if active is not None:
            if status == "waiting_input" and active.wait_started is None:
                active.wait_started = time.monotonic()
            elif status != "waiting_input" and active.wait_started is not None:
                active.started += time.monotonic() - active.wait_started
                active.wait_started = None
        task = self._update(task, status=status)
        self._append(
            task, "task.status", {"status": task.status.value, "message": message}
        )
        return task

    def _cancel(self, task: AgentTask, reason: str) -> None:
        """Cancel a non-terminal task (caller's transaction); running work is asked to stop."""
        held = task.status == "waiting_input" and task.attempt_id is None
        if task.status == "queued" or held:
            self._finish(task, AgentTaskCompletion(status="cancelled"))
        elif task.status != "cancelling":
            self._status(task, "cancelling", reason)
            active = self._active_for(task.task_id)
            if active:
                active.cancel_requested = time.monotonic()

    def _chain_head(self, task: AgentTask) -> AgentTask:
        """The task that carries the job on now: follow quick-to-deep handoffs."""
        seen = {task.task_id}
        while task.escalated_to and task.escalated_to not in seen:
            seen.add(task.escalated_to)
            task = self._task(task.escalated_to)
        return task

    def _effects(self, task_id: str) -> tuple[AgentEffect, ...]:
        effects = []
        for row in self._store.tool_calls(task_id):
            if row["result"] is not None:
                effects.extend(
                    AgentHostToolResult.model_validate_json(row["result"]).effects
                )
            elif row["effect_kind"] != "read":
                effects.append(
                    AgentEffect(
                        call_id=row["call_id"],
                        tool_name=row["name"],
                        state="unknown",
                        description="The host operation did not record a final result",
                    )
                )
        return tuple(effects)

    def _declares_escalation(self, task: AgentTask, completion) -> bool:
        """Whether a completion is really a handoff request (escalation mixin)."""
        return False

    def _on_task_finished(self, task: AgentTask, completion: AgentTaskCompletion) -> None:
        """Hook inside the finishing transaction (role deliveries mixin)."""

    def _on_input_requested(self, task: AgentTask, request: AgentInputRequest) -> None:
        """Hook inside the transaction that starts waiting (role deliveries mixin)."""

    def _void_deliveries(
        self, conversation_id: str, branch_id: str, chat_instance_id: str
    ) -> None:
        """Drop a closed context's unread deliveries (role deliveries mixin)."""

    def _await_input(
        self, task: AgentTask, request: AgentInputRequest, *, hold: bool = False, message: str = ""
    ) -> AgentTask:
        """Record ``request`` as the one input the task now waits on (caller's transaction)."""
        record = {"request": request.to_wire(), "answer": None}
        self._store.put(
            "input",
            f"{task.task_id}:{request.input_request_id}",
            {**record, "hold": True} if hold else record,
        )
        # A task waits on one request at a time; the newest one is current.
        self._store.put(
            "input_pending", task.task_id, {"inputRequestId": request.input_request_id}
        )
        self._append(task, "input.requested", request.to_wire())
        task = self._status(task, "waiting_input", message)
        self._on_input_requested(task, request)
        return task

    def _pending_input(self, task: AgentTask) -> AgentInputRequest | None:
        """The unanswered, unexpired request a waiting task waits on now."""
        if task.status != "waiting_input":
            return None
        pointer = self._store.get("input_pending", task.task_id)
        record = pointer and self._store.get(
            "input", f"{task.task_id}:{pointer['inputRequestId']}"
        )
        if not record or record["answer"] is not None:
            return None
        request = AgentInputRequest.model_validate(record["request"])
        if request.expires_at is not None and request.expires_at <= _now():
            return None
        return request

    def _settle_open_writes(self, task: AgentTask) -> list[dict]:
        """Verify unreported writes from the file content (native tool gate)."""
        return []

    def _finish(self, task: AgentTask, completion: AgentTaskCompletion) -> None:
        if task.status.is_terminal:
            return
        active = self._active_for(task.task_id)
        if active and active.abort_error and completion.status == "succeeded" and task.status != "cancelling":
            # A late completion cannot undo a limit enforced before the dispatcher stopped the worker.
            completion = AgentTaskCompletion(status="interrupted", result=completion.result, error=active.abort_error)
        checks = self._settle_open_writes(task)
        if checks and completion.error is not None:
            completion = completion.model_copy(
                update={
                    "error": completion.error.model_copy(
                        update={
                            "details": {
                                **completion.error.details,
                                "writeChecks": checks,
                            }
                        }
                    )
                }
            )
        cancellation_stopped_input = (
            completion.status == "failed"
            and completion.error
            and completion.error.code in ("INPUT_EXPIRED", "TOOL_DENIED")
        )
        if task.status == "cancelling" and (
            completion.status == "succeeded" or cancellation_stopped_input
        ):
            completion = AgentTaskCompletion(
                status="cancelled", result=completion.result
            )
        effects = self._effects(task.task_id)
        result = completion.result
        artifacts = tuple(
            AgentArtifact.model_validate(record["artifact"])
            for record in self._store.records("artifact")
            if record["taskId"] == task.task_id
        )
        if result is not None:
            result = result.model_copy(
                update={"effects": effects, "artifacts": artifacts}
            )
        elif effects or artifacts:
            result = AgentResult(
                summary="Execution stopped; recorded operations are retained.",
                effects=effects,
                artifacts=artifacts,
            )
        completion = AgentTaskCompletion(
            status=completion.status, result=result, error=completion.error
        )
        task = self._update(
            task,
            status=completion.status.value,
            result=result.to_wire() if result else None,
            error=completion.error.to_wire() if completion.error else None,
        )
        self._append(task, "task.status", {"status": task.status.value})
        self._append(task, "task.completed", completion.to_wire())
        self._on_task_finished(task, completion)
        self._pending_completion.pop(task.task_id, None)
        slot = self._slot_for(task.task_id)
        if slot:
            # Pi workers have no external route. Use the session that actually ran,
            # even if the user's defaults have changed in the meantime.
            if self.executor_registry and slot.active.start_sent and slot.active.session:
                self.executor_registry.record_attempt(slot.active.session, completion)
            slot.active = None
        self._cv.notify_all()

    def read_events(
        self, client, task_id: str, after_seq: int, limit: int
    ) -> AgentEventPage:
        with self._cv:
            self._authorize_task(task_id, client)
            _validate_page(limit)
            if type(after_seq) is not int or after_seq < 0:
                raise fault("INVALID_REQUEST", "Invalid event cursor")
            rows = self._store.read_events(task_id, after_seq, limit)
            known = {value.value for value in AgentEventType}
            events = tuple(
                AgentEvent.model_validate(value)
                for value in rows
                if value["type"] in known
            )
            return AgentEventPage(
                task_id=task_id,
                events=events,
                next_seq=rows[-1]["eventSeq"] if rows else after_seq,
            )

    def publish_text_artifact(
        self,
        task_id: str,
        text: str,
        *,
        title: str,
        kind: str = "report",
        mime_type: str = "text/plain",
    ) -> AgentArtifact:
        with self._cv, self._store.transaction():
            task = self._task(task_id)
            if task.status.is_terminal:
                raise fault(
                    "INVALID_REQUEST",
                    "Cannot publish an artifact after task completion",
                )
            artifact = AgentArtifact(
                artifact_id=_id("aa"),
                kind=kind,
                title=title,
                mime_type=mime_type,
                size=len(text.encode("utf-8")),
                revision=hashlib.sha256(text.encode("utf-8")).hexdigest(),
            )
            self._store.put(
                "artifact",
                artifact.artifact_id,
                {
                    "taskId": task_id,
                    "artifact": artifact.to_wire(),
                    "text": text,
                },
            )
            self._append(task, "artifact.created", {"artifact": artifact.to_wire()})
            return artifact

    def _reported_operation(self, task: AgentTask, operation_id: str) -> None:
        """Some native actions give us only a completion. Never fabricate prior consent."""
        if not self._store.count_tool_once(task.task_id, "external:" + operation_id):
            return
        limit = task.limits.max_tool_calls
        active = self._active_for(task.task_id)
        if limit is None or not active or active.abort_error or task.status == "cancelling":
            return
        if self._store.tool_count(task.task_id) > limit + active.extra_calls:
            active.abort_error = AgentError(
                code="LIMIT_EXCEEDED", message="Executor reported work beyond the tool call limit",
                details={"limit": "maxToolCalls", "reportedAfterExecution": True},
            )
            self._cv.notify_all()

    def _notification(self, method: str, params: dict) -> None:
        if method != "task.event":
            raise ValueError("Unknown worker notification")
        raw = params["event"]
        if (
            not isinstance(raw.get("type"), str)
            or not raw["type"].strip()
            or not isinstance(raw.get("payload"), dict)
        ):
            raise ValueError("Invalid worker event body")
        known = raw.get("type") in {value.value for value in AgentEventType}
        event = AgentBackendEvent.model_validate(
            raw if known else {**raw, "type": "usage.updated", "payload": {}}
        )
        with self._cv, self._store.transaction():
            task = self._task(params["taskId"])
            if task.status.is_terminal or task.attempt_id != event.attempt_id:
                return  # Late traffic from a finished attempt cannot change its state.
            if not self._store.record_worker_event(
                event.attempt_id, event.worker_seq, _fingerprint(raw)
            ):
                return
            if known and event.type == "task.completed":
                if self._declares_escalation(task, event.payload):
                    return  # The dispatcher hands the task over instead.
                if any(key[0] == task.task_id for key in self._inflight):
                    self._pending_completion[task.task_id] = event.payload
                else:
                    self._finish(task, event.payload)
            elif known and event.type == "task.status":
                if task.status == "cancelling" and event.payload.status == "running":
                    return
                if (
                    event.payload.status.is_terminal
                    or event.payload.status != task.status
                ):
                    raise ValueError("Backend cannot override host task state")
                self._append(task, raw["type"], raw["payload"])
            elif known and event.type in (
                "tool.started",
                "tool.completed",
                "input.requested",
                "input.resolved",
                "input.expired",
                "artifact.created",
            ):
                raise ValueError("Host-owned event cannot be emitted by a backend")
            else:
                # Some external tools complete without asking permission. The adapter
                # supplies the executor ID, never a display label or a guessed target.
                if known and event.type == "activity.updated":
                    activity = event.payload
                    if activity.kind == "tool" and activity.status == "succeeded" and activity.operation_id:
                        self._reported_operation(task, activity.operation_id)
                self._append(task, raw["type"], raw["payload"])
