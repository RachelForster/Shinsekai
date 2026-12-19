"""A launched role chat gets its own delegation credential, and nobody else's."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.agent.delegation.delegate_task import (
    DELEGATION_BASE_URL_ENV,
    DELEGATION_TOKEN_ENV,
    DelegationCredentials,
    DelegationGrant,
)
from application.agent.delegation.list_chat_tasks import ChatTaskScope
from application.chat import composition
from application.chat.host.delegation_launch import grant_delegation
from application.chat.host.ports import LaunchPlan, LaunchRejected
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
from core.chat_history.storage import legacy_active_history_branch, session_id_for_history_path
from frontend_bridge_core.transport import in_process_chat
from frontend_bridge_core.transport.agent_delegation_http import agent_delegation_from_environment

pytestmark = pytest.mark.unit


def _plan(history: str, **extra: str) -> LaunchPlan:
    environment = {CHAT_LAUNCH_CONFIG_ENV: json.dumps({"history": history}), "PATH": "x", **extra}
    return LaunchPlan(command=["main.py"], cwd=Path("."), environment=environment)


def _state(credentials: DelegationCredentials | None, http_base: str = "http://127.0.0.1:8765/"):
    agent = None if credentials is None else SimpleNamespace(
        delegations=SimpleNamespace(issue_credential=credentials.issue))
    return SimpleNamespace(chat_stream=SimpleNamespace(http_base=http_base), services=SimpleNamespace(agent=agent))


@pytest.fixture
def history(tmp_path) -> str:
    return str(tmp_path / "chat_session" / "history.json")


def test_the_chat_gets_a_credential_bound_to_its_own_conversation_branch(history, caplog):
    credentials = DelegationCredentials()
    plan = _plan(history)

    with caplog.at_level(logging.DEBUG):
        granted = grant_delegation(_state(credentials), plan)

    token = granted.environment[DELEGATION_TOKEN_ENV]
    assert granted.environment[DELEGATION_BASE_URL_ENV] == "http://127.0.0.1:8765"  # no path
    assert credentials.verify(token) == DelegationGrant(
        session_id_for_history_path(history), legacy_active_history_branch(history)
    )
    assert DELEGATION_TOKEN_ENV not in plan.environment  # the prepared plan is left as it was
    assert token not in repr(granted) and token not in caplog.text
    client = agent_delegation_from_environment(granted.environment)
    assert client is not None and token not in repr(client)


def test_a_relaunch_replaces_the_previous_credential(history):
    credentials = DelegationCredentials()
    first = grant_delegation(_state(credentials), _plan(history)).environment[DELEGATION_TOKEN_ENV]
    second = grant_delegation(_state(credentials), _plan(history)).environment[DELEGATION_TOKEN_ENV]

    assert credentials.verify(first) is None and credentials.verify(second) is not None


@pytest.mark.parametrize(
    ("credentials", "http_base", "with_history"),
    [(None, "http://127.0.0.1:1", True), (DelegationCredentials(), "", True), (DelegationCredentials(), "x", False)],
    ids=["no agent", "no bridge address", "no history"],
)
def test_without_everything_it_needs_the_chat_gets_no_delegation_and_no_stale_one(
    history, credentials, http_base, with_history
):
    stale = {DELEGATION_BASE_URL_ENV: "http://old", DELEGATION_TOKEN_ENV: "old-token"}
    plan = _plan(history if with_history else "", **stale)

    granted = grant_delegation(_state(credentials, http_base), plan)

    assert DELEGATION_BASE_URL_ENV not in granted.environment
    assert DELEGATION_TOKEN_ENV not in granted.environment
    assert granted.environment["PATH"] == "x"


def test_a_credential_that_cannot_be_issued_leaves_the_chat_without_delegation(history, caplog):
    def refuse(*_args):
        raise RuntimeError("agent closed")

    state = SimpleNamespace(chat_stream=SimpleNamespace(http_base="http://127.0.0.1:1"),
                            services=SimpleNamespace(agent=SimpleNamespace(delegations=SimpleNamespace(
                                issue_credential=refuse))))
    with caplog.at_level(logging.WARNING):
        granted = grant_delegation(state, _plan(history))

    assert DELEGATION_TOKEN_ENV not in granted.environment
    assert "credential not issued" in caplog.text


@pytest.mark.parametrize("credentials", [DelegationCredentials(), None], ids=["agent", "no agent"])
def test_each_launch_records_the_scope_the_chat_delegates_from(history, credentials):
    state = _state(credentials)
    state.chat_task_scope = ChatTaskScope("an-earlier-chat", "main")

    grant_delegation(state, _plan(history))

    assert state.chat_task_scope == ChatTaskScope(
        session_id_for_history_path(history), legacy_active_history_branch(history)
    )
    grant_delegation(state, _plan(""))
    assert state.chat_task_scope is None  # a chat without a history delegates from nowhere


def test_a_rejected_launch_passes_through():
    rejected = LaunchRejected("no main.py")
    assert grant_delegation(_state(DelegationCredentials()), rejected) is rejected


def test_every_chat_launch_goes_through_the_grant(monkeypatch, history):
    credentials = DelegationCredentials()
    launched: list = []
    monkeypatch.setattr(composition._launch_preparation, "prepare", lambda state, **_kw: _plan(history))
    monkeypatch.setattr(composition, "_supervisor", SimpleNamespace(
        launch=lambda prepare, **_kw: launched.append(prepare()) or ""))

    composition._launch_chat(_state(credentials), session_id="s")

    (plan,) = launched
    assert credentials.verify(plan.environment[DELEGATION_TOKEN_ENV]) is not None


def test_an_in_process_chat_takes_its_own_credential_and_drops_the_last_ones(monkeypatch):
    monkeypatch.setenv(DELEGATION_TOKEN_ENV, "previous-chat")
    monkeypatch.setenv(DELEGATION_BASE_URL_ENV, "http://old")

    in_process_chat._apply_safe_session_env({DELEGATION_TOKEN_ENV: "this-chat", DELEGATION_BASE_URL_ENV: "http://new"})
    assert (os.environ[DELEGATION_TOKEN_ENV], os.environ[DELEGATION_BASE_URL_ENV]) == ("this-chat", "http://new")

    in_process_chat._apply_safe_session_env({"SHINSEKAI_MEMORY_SEARCH_LIMIT": "5"})
    assert DELEGATION_TOKEN_ENV not in os.environ and DELEGATION_BASE_URL_ENV not in os.environ
