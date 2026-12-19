"""Agent input requests from the worker and the trusted user's answers."""

from __future__ import annotations

from datetime import timedelta

from core.agent.ipc import fault
from sdk.agent import (
    AgentInputAnswer,
    AgentInputExpired,
    AgentInputRequest,
    AgentTask,
    AgentTaskCompletion,
)
from application.agent.execution.record_task_events import AgentTaskRecords, _now


class AgentInputExchange(AgentTaskRecords):
    """Blocks a worker input request until the real user answers or it expires."""

    def respond_input(
        self, client, task_id: str, answer: AgentInputAnswer
    ) -> AgentTask:
        with self._cv, self._store.transaction():
            task = self._authorize_task(task_id, client)
            if client.origin.kind != "user":
                raise fault(
                    "AUTH_REQUIRED", "Only the real user can answer Agent input"
                )
            key = f"{task_id}:{answer.input_request_id}"
            record = self._store.get("input", key)
            if not record:
                raise fault("INPUT_EXPIRED", "Agent input request was not found")
            if record["answer"] is not None:
                if AgentInputAnswer.model_validate(record["answer"]) != answer:
                    raise fault(
                        "IDEMPOTENCY_CONFLICT",
                        "Agent input already has a different answer",
                    )
                return task
            request = AgentInputRequest.model_validate(record["request"])
            if task.status != "waiting_input" or request.expires_at <= _now():
                raise fault("INPUT_EXPIRED", "Agent input request has expired")
            if request.options and answer.value not in [
                option.value for option in request.options
            ]:
                raise fault(
                    "INVALID_REQUEST", "Answer is not one of the offered options"
                )
            if request.kind == "confirmation" and type(answer.value) is not bool:
                raise fault(
                    "INVALID_REQUEST",
                    "Confirmation requires an explicit boolean answer",
                )
            self._store.put("input", key, {**record, "answer": answer.to_wire()})
            self._append(task, "input.resolved", {"answer": answer.to_wire()})
            if record.get("hold"):
                # A handoff paused for review: continue only on an explicit yes.
                if answer.value is True:
                    task = self._status(task, "queued", "The user checked the files")
                else:
                    self._finish(task, AgentTaskCompletion(status="cancelled"))
                    task = self._task(task_id)
                self._cv.notify_all()
                return task
            task = self._status(task, "running")
            self._cv.notify_all()
            return task

    def _request_input(
        self, task_id: str, request: AgentInputRequest
    ) -> AgentInputAnswer:
        with self._cv:
            task = self._task(task_id)
            if task.status != "running" or self._closing:
                raise fault(
                    "INPUT_EXPIRED", "Task is no longer accepting input requests"
                )
            timeout_ms = self._session_record(task.session_id)["profile"][
                "inputTimeoutMs"
            ]
            expires = min(
                request.expires_at or (_now() + timedelta(milliseconds=timeout_ms)),
                _now() + timedelta(milliseconds=timeout_ms),
            )
            request = request.model_copy(update={"expires_at": expires})
            key = f"{task_id}:{request.input_request_id}"
            if self._store.get("input", key):
                raise fault("IDEMPOTENCY_CONFLICT", "Input request ID was already used")
            with self._store.transaction():
                self._store.put(
                    "input", key, {"request": request.to_wire(), "answer": None}
                )
                self._append(task, "input.requested", request.to_wire())
                self._status(task, "waiting_input")
            while True:
                record = self._store.get("input", key)
                if record["answer"] is not None:
                    return AgentInputAnswer.model_validate(record["answer"])
                task = self._task(task_id)
                if task.status != "waiting_input" or self._closing:
                    raise fault(
                        "INPUT_EXPIRED",
                        "Agent input request expired or its task stopped",
                    )
                if _now() >= expires:
                    # Nobody answered: the task goes on without the answer. Left in
                    # waiting_input, every later tool call would be refused.
                    with self._store.transaction():
                        self._append(
                            task,
                            "input.expired",
                            AgentInputExpired(
                                input_request_id=request.input_request_id
                            ).to_wire(),
                        )
                        self._status(task, "running", "The question expired unanswered")
                    self._cv.notify_all()
                    raise fault(
                        "INPUT_EXPIRED",
                        "Agent input request expired or its task stopped",
                    )
                self._cv.wait(timeout=0.1)
