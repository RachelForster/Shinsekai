"""Shared fixtures for the executor-profile tests (real worker, mock backend)."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from application.agent.management import AgentProfile, AgentService
from application.agent.execution.task_profiles import DEEP_PROFILE, QUICK_PROFILE
from sdk.agent import (
    AgentBackendConfig,
    AgentInputAnswer,
    AgentLimits,
    AgentOrigin,
    AgentRequestError,
    AgentSessionRequest,
    AgentTaskRequest,
)

USER = AgentOrigin(kind="user", caller_id="gate-user")


class Folders:
    def __init__(self, root: Path):
        self.authorized = root / "authorized"
        self.private = root / "private"
        self.state = root / "sessions"
        for folder in (self.authorized, self.private, self.state):
            folder.mkdir()
        self.roots = [str(self.authorized)]


def make_service(tmp_path: Path, folders: Folders) -> AgentService:
    return AgentService(
        tmp_path / "agent.sqlite",
        backend=AgentBackendConfig(
            backend_id="mock", backend_version="1", state_ref=str(folders.state)
        ),
        profiles=(AgentProfile(), QUICK_PROFILE, DEEP_PROFILE),
        authorized_roots=lambda: list(folders.roots),
        model_refs={"quick": "quick-model", "deep": "deep-model"},
    )


def start(service, profile, plan, *, limits=None, request_id="request-1"):
    client = service.bind(USER, profile_ids=("basic", "quick", "deep"))
    session = client.create_session(
        AgentSessionRequest(backend_id="mock", profile_id=profile, model_ref="model")
    )
    receipt = client.submit_task(
        AgentTaskRequest(
            request_id=request_id,
            session_id=session.session_id,
            origin=USER,
            input={"text": "Do the job."},
            context=[{"kind": "text", "source": "mock:plan", "text": json.dumps(plan)}],
            limits=limits or AgentLimits(),
            lifetime="detached",
        )
    )
    return client, receipt.task_id


def wait_for(predicate, *, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("Agent condition did not become true")


def terminal(client, task_id):
    return wait_for(
        lambda: task if (task := client.get_task(task_id)).status.is_terminal else None
    )


def pending_request(client, task_id) -> dict | None:
    """The unanswered input request of a waiting task, as its wire payload."""
    if client.get_task(task_id).status != "waiting_input":
        return None
    requested, resolved = [], 0
    for event in client.read_events(task_id, limit=1000).events:
        if event.type == "input.requested":
            payload = event.payload
            requested.append(payload.to_wire() if hasattr(payload, "to_wire") else payload)
        elif event.type in ("input.resolved", "input.expired"):
            resolved += 1
    return requested[-1] if len(requested) > resolved else None


def answer(client, task_id, value, *, key=None) -> dict:
    request = wait_for(lambda: pending_request(client, task_id))
    if key is not None:
        assert request["messageKey"] == key
    client.respond_input(
        task_id,
        AgentInputAnswer(input_request_id=request["inputRequestId"], value=value),
    )
    return request


class Approver:
    """Answers every confirmation of the given tasks in the background."""

    def __init__(self, client, value=True):
        self.client, self.value = client, value
        self.task_ids: set[str] = set()
        self.seen: list[dict] = []
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def __enter__(self):
        self._thread.start()
        return self

    def __exit__(self, *exc):
        self._stop.set()
        self._thread.join(timeout=5)

    def _run(self):
        while not self._stop.is_set():
            for task_id in list(self.task_ids):
                try:
                    request = pending_request(self.client, task_id)
                    if request:
                        self.client.respond_input(
                            task_id,
                            AgentInputAnswer(
                                input_request_id=request["inputRequestId"],
                                value=self.value,
                            ),
                        )
                        self.seen.append(request)
                except AgentRequestError:
                    pass
            time.sleep(0.02)


class ApproveWrites(Approver):
    """Says yes to each confirmation of any of the client's tasks, as the user would.

    For tests about how a host write executes rather than whether it may: app
    operations that write ask the user before they run.
    """

    def _run(self):
        while not self._stop.is_set():
            try:
                waiting = self.client.list_tasks(statuses=("waiting_input",), limit=1000).tasks
            except AgentRequestError:
                waiting = ()
            self.task_ids.update(task.task_id for task in waiting)
            for task_id in list(self.task_ids):
                try:
                    request = pending_request(self.client, task_id)
                    if request and request["kind"] == "confirmation":
                        self.client.respond_input(
                            task_id,
                            AgentInputAnswer(input_request_id=request["inputRequestId"], value=True),
                        )
                        self.seen.append(request)
                except AgentRequestError:
                    pass
            time.sleep(0.02)


def native_data(task) -> list[dict]:
    return task.result.data["native"]


def children(client, parent_id):
    return [
        task
        for task in client.list_tasks(limit=1000).tasks
        if task.parent_task_id == parent_id
    ]
