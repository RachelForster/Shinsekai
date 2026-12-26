"""An attempt belongs to exactly one worker, even while another waits for input."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field

from application.agent.supervise_worker import AgentWorkerSupervisor
from core.agent.external_agents import session_executor
from core.agent.ipc import fault
from core.agent.permissions.permission_policy import path_within
from sdk.agent import AgentBackendDescriptor, AgentError, AgentSession


@dataclass
class _Execution:
    task_id: str
    attempt_id: str
    started: float
    cancel_requested: float | None = None
    cancel_sent: bool = False
    start_sent: bool = False
    session: AgentSession | None = None
    abort_error: AgentError | None = None
    process_ids: set[int] = field(default_factory=set)
    escalation: dict | None = None
    extra_calls: int = 0
    extra_wall_ms: int = 0
    budget_due: bool = False
    renewing_budget: bool = False
    wait_started: float | None = None


@dataclass(eq=False)
class WorkerSlot:
    supervisor: AgentWorkerSupervisor
    active: _Execution | None = None
    descriptor: AgentBackendDescriptor | None = None
    route: str | None = None
    boot: str | None = None
    thread: threading.Thread | None = None

    def guard_callbacks(self, owner) -> None:
        """Never allow a worker to report events or approvals for its neighbour."""
        def matches(task_id, attempt_id):
            with owner._cv:
                active = self.active
                return active is not None and (task_id, attempt_id) == (active.task_id, active.attempt_id)

        def request(method, params):
            if not matches(params.get("taskId"), params.get("attemptId")):
                raise fault("TOOL_DENIED", "Callback belongs to a different worker")
            return owner._host_request(method, params)

        def notify(method, params):
            if matches(params.get("taskId"), params.get("event", {}).get("attemptId")):
                owner._notification(method, params)

        self.supervisor.handler = request
        self.supervisor.notification = notify


def independent(left: AgentSession, right: AgentSession) -> bool:
    """Keep one program and overlapping project directories serialized."""
    if left.session_id == right.session_id or session_executor(left)[0] == session_executor(right)[0]:
        return False
    a, b = left.project_dir, right.project_dir
    return not (a and b and (path_within(a, b) or path_within(b, a)))


def next_task(owner, slot: WorkerSlot):
    """Under the service lock. Start a second job only across an active input wait."""
    other = next((s.active for s in owner._slots if s is not slot and s.active), None)
    if other is None:
        if slot is not owner._slots[0] or owner._inflight:
            return None
    elif other.wait_started is None or other.cancel_requested is not None:
        return None
    elif any(task_id != other.task_id for task_id, _ in owner._inflight):
        return None
    waiting = [t for t in owner._tasks() if t.status == "queued"]
    if not waiting:
        return None
    if other:
        current = owner._task(other.task_id)
        if current.status != "waiting_input":
            return None
        running = AgentSession.model_validate(owner._session_record(current.session_id))
        waiting = [
            t for t in waiting
            if independent(running, AgentSession.model_validate(owner._session_record(t.session_id)))
        ]
    return next((t for t in waiting if t.parent_task_id), waiting[0] if waiting else None)
