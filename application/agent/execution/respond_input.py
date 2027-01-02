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


def _option_value(request: AgentInputRequest, answer: str) -> str:
    """Preserve wire values and accept unambiguous button labels or 1-based positions."""
    if not request.options or answer in {item.value for item in request.options}:
        return answer
    word = answer.strip().casefold()
    matches = {
        option.value for index, option in enumerate(request.options, 1)
        if option.label.strip().casefold() == word or word == str(index)
    }
    if len(matches) != 1:
        raise fault("INVALID_REQUEST", "Answer does not identify one offered option")
    return matches.pop()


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

    def answer_role_question(
        self, client, task_id: str, question_id: str, answer: str
    ) -> AgentTask:
        """The role passes on the user's spoken answer to the question it was told.

        Only a text question, and only the one the task waits on now: an approval
        stays on the task card (``CONFIRMATION_REQUIRED``), and an answer to an
        earlier or already settled question is refused (``INPUT_STALE``) so it
        cannot land on a newer question. Repeating an accepted answer is harmless.
        """
        with self._cv, self._store.transaction():
            self._ensure_open()
            task = self._authorize_task(task_id, client)
            if client.origin.kind != "roleplay":
                raise fault("AUTH_REQUIRED", "Only the role chat answers through this entry")
            record = self._store.get("input", f"{task_id}:{question_id}")
            if record is None:
                raise fault("INPUT_STALE", "The task is not waiting on this question")
            request = AgentInputRequest.model_validate(record["request"])
            if request.kind != "question" or record.get("hold"):
                raise fault(
                    "CONFIRMATION_REQUIRED",
                    "Only the user can approve this, on the task card",
                )
            value = AgentInputAnswer(
                input_request_id=question_id, value=_option_value(request, answer)
            )
            if record["answer"] is not None:
                if record.get("answeredBy") == "roleplay" and record["answer"] == value.to_wire():
                    return task
                raise fault("INPUT_STALE", "This question was already answered")
            pending = self._pending_input(task)
            if pending is None or pending.input_request_id != question_id:
                raise fault("INPUT_STALE", "The task is not waiting on this question")
            self._store.put(
                "input",
                f"{task_id}:{question_id}",
                {**record, "answer": value.to_wire(), "answeredBy": "roleplay"},
            )
            self._append(task, "input.resolved", {"answer": value.to_wire()})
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
                self._await_input(task, request)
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
