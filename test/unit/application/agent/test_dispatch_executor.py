"""A delegated task may name its executor; the host still picks profile and model."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.agent.execution.dispatch_task import dispatch_task
from sdk.agent import AgentOrigin, AgentRequestError, AgentTaskReceipt

REFS = {
    "basic": "main",
    "quick": "quick-model",
    "deep": "deep-model",
    "executor:builtin": "deep-model",
    "executor:claude": "external:claude:x",
    "executor:codex": "external:codex:y",
}


class Client:
    origin = AgentOrigin(kind="user", caller_id="test")

    def __init__(self):
        self.sessions = []

    def create_session(self, request):
        self.sessions.append((request.profile_id, request.model_ref))
        return SimpleNamespace(session_id=f"as-{len(self.sessions)}")

    def submit_task(self, request):
        return AgentTaskReceipt(task_id="task-1", status="queued")

    def close_session(self, session_id):
        pass


def _dispatch(effort, executor=None):
    client = Client()
    dispatch_task(
        client,
        backend_id="pi",
        model_refs=REFS,
        effort=effort,
        text="do it",
        request_id="r1",
        executor=executor,
    )
    return client.sessions[0]


def test_named_executor_takes_the_whole_job():
    assert _dispatch("light", "codex") == ("deep", "external:codex:y")
    assert _dispatch("heavy", "builtin") == ("deep", "deep-model")
    assert _dispatch("light", "builtin") == ("quick", "quick-model")
    assert _dispatch("heavy") == ("deep", "deep-model")  # None named: the built-in one.


def test_a_program_not_installed_is_refused():
    with pytest.raises(AgentRequestError) as raised:
        _dispatch("heavy", "antigravity")
    assert raised.value.error.code == "BACKEND_UNAVAILABLE"
    assert raised.value.error.details["reason"] == "executor_unavailable"
