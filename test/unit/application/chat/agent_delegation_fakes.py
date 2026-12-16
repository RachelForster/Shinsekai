"""Shared doubles for the role chat's delegated-task reports: contracts and a fake host."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sdk.agent import (
    AgentDelegatedTask,
    AgentDelegatedTaskPage,
    AgentDelivery,
    AgentError,
    AgentInputRequest,
    AgentOrigin,
    AgentRequestError,
    AgentTask,
    AgentTaskCompletion,
    AgentTaskReceipt,
    AgentTaskStatus,
)

NOW = datetime(2026, 12, 15, tzinfo=timezone.utc)


def origin(epoch: int = 0) -> AgentOrigin:
    return AgentOrigin(
        kind="roleplay", caller_id="roleplay:ci-01", conversation_id="chat-01", branch_id="main",
        chat_instance_id="ci-01", source_turn_id="turn-01", context_epoch=epoch,
    )


def result_delivery(
    delivery_id: str = "ad_1", *, task_id: str = "at-1", summary: str = "Renamed 3 files.",
    status: str = "succeeded", artifacts: int = 0, epoch: int = 0, error: str = "",
) -> AgentDelivery:
    if status == "succeeded":
        result = {"summary": summary, "artifacts": [
            {"artifactId": f"af-{n}", "kind": "file", "title": f"out-{n}.txt", "mimeType": "text/plain",
             "size": 1, "revision": "r1"} for n in range(artifacts)
        ]}
        completion = AgentTaskCompletion.model_validate({"status": status, "result": result})
    else:
        completion = AgentTaskCompletion.model_validate(
            {"status": status, "error": {"code": "FAILED", "message": error or "It broke."}}
            if status in ("failed", "interrupted") else {"status": status}
        )
    return AgentDelivery(
        delivery_id=delivery_id, task_id=task_id, origin=origin(epoch), completion=completion,
        request_text="Tidy the notes folder", root_task_id=task_id, created_at=NOW,
    )


def question_delivery(
    delivery_id: str = "ad_q1", *, task_id: str = "at-1", question_id: str = "q-1",
    question: str = "Which folder?", kind: str = "question",
) -> AgentDelivery:
    return AgentDelivery(
        delivery_id=delivery_id, task_id=task_id, origin=origin(), kind=kind,
        input_request=AgentInputRequest(input_request_id=question_id, kind=kind, question=question),
        request_text="Tidy the notes folder", root_task_id=task_id, created_at=NOW,
    )


def task(
    task_id: str = "at-1", *, status: str = "running", minutes: int = 0, text: str = "Tidy the notes folder",
    summary: str = "", epoch: int = 0,
) -> AgentTask:
    stamp = (NOW + timedelta(minutes=minutes)).isoformat()
    wire = {
        "requestId": f"rq-{task_id}", "sessionId": "as-1", "taskId": task_id, "status": status,
        "origin": origin(epoch).to_wire(), "input": {"text": text}, "lifetime": "origin-bound",
        "createdAt": stamp, "updatedAt": stamp,
    }
    if status == "succeeded":
        wire["result"] = {"summary": summary or "Done."}
    elif status in ("failed", "interrupted"):
        wire["error"] = {"code": "FAILED", "message": summary or "It broke."}
    return AgentTask.model_validate(wire)


def delegated(item: AgentTask, *, question_id: str | None = None) -> AgentDelegatedTask:
    pending = (
        AgentInputRequest(input_request_id=question_id, kind="question", question="Which folder?")
        if question_id else None
    )
    return AgentDelegatedTask(task=item, pending_input=pending)


class FakeHost:
    """The delegation host as the chat sees it: requester and inbox over in-memory state."""

    def __init__(self) -> None:
        self.tasks: dict[str, AgentDelegatedTask] = {}
        self.pending: dict[str, AgentDelivery] = {}
        self.acked: list[str] = []
        self.answers: list[tuple[str, str, str]] = []
        self.invalidations: list[tuple[str, str, str]] = []
        self.calls: list[str] = []
        self.fail: set[str] = set()
        self.before: dict[str, list] = {}
        """Host-side events to run once right before a call (what happens between two calls)."""

    def _call(self, name: str) -> None:
        self.calls.append(name)
        for event in self.before.pop(name, []):
            event()
        if name in self.fail:  # like the HTTP client: an outage is worth retrying
            raise AgentRequestError(AgentError(code="BACKEND_UNAVAILABLE", message="down", retryable=True))

    # -- requester --------------------------------------------------------------------------
    def request_agent(self, request) -> AgentTaskReceipt:
        self._call("request_agent")
        task_id = f"at-{len(self.tasks) + 1}"
        self.tasks[task_id] = delegated(task(task_id, status="queued", text=request.task))
        return AgentTaskReceipt(task_id=task_id)

    def get_agent_task(self, task_id: str) -> AgentTask:
        self._call("get_agent_task")
        return self.tasks[task_id].task

    def cancel_agent_task(self, task_id: str) -> AgentTask:
        self._call("cancel_agent_task")
        return self.tasks[task_id].task

    def list_agent_tasks(self, *, recent: int = 10) -> AgentDelegatedTaskPage:
        self._call("list_agent_tasks")
        return AgentDelegatedTaskPage(tasks=list(self.tasks.values()))

    def answer_agent_question(self, task_id: str, question_id: str, answer: str) -> AgentTask:
        """Only the question the task waits on now; its deliveries go stale once answered."""
        self._call("answer_agent_question")
        item = self.tasks[task_id]
        if item.pending_input is None or item.pending_input.input_request_id != question_id:
            raise AgentRequestError(AgentError(code="INPUT_STALE", message="not waiting on it"))
        self.answers.append((task_id, question_id, answer))
        self.tasks[task_id] = delegated(item.task.model_copy(update={"status": AgentTaskStatus.RUNNING}))
        self.pending = {
            key: value for key, value in self.pending.items()
            if value.input_request is None or value.input_request.input_request_id != question_id
        }
        return self.tasks[task_id].task

    # -- inbox ------------------------------------------------------------------------------
    def read_deliveries(self, *, limit: int = 100):
        self._call("read_deliveries")
        return tuple(self.pending.values())[:limit]

    def ack_delivery(self, delivery_id: str) -> None:
        self._call("ack_delivery")
        self.acked.append(delivery_id)
        self.pending.pop(delivery_id, None)

    def invalidate_origin(self, *, conversation_id: str, branch_id: str, reason: str) -> None:
        self._call("invalidate_origin")
        self.invalidations.append((conversation_id, branch_id, reason))

    # -- host side --------------------------------------------------------------------------
    def deliver(self, delivery: AgentDelivery) -> None:
        self.pending[delivery.delivery_id] = delivery

    def set_task(self, item: AgentTask, *, question_id: str | None = None) -> None:
        self.tasks[item.task_id] = delegated(item, question_id=question_id)
