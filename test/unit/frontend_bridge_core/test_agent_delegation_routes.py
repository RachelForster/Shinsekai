"""Role-chat delegation over the real bridge: credential scope, answers and the inbox."""

from __future__ import annotations

import http.client
import json
import logging
import threading
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from application.agent.delegation.delegate_task import DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV
from application.agent.runtime import AgentRuntime
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.http_auth import is_agent_delegation_path
from frontend_bridge_core.transport.agent_delegation_http import (
    HttpAgentDelegation,
    agent_delegation_from_environment,
)
from sdk.agent import (
    AgentDelegationRequest,
    AgentRequestError,
    AgentSessionRequest,
    AgentTaskRequest,
)
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for

MASTER = "bridge-test-secret"


@pytest.fixture
def bridge(tmp_path):
    runtime = AgentRuntime(ModelConfig(), tmp_path, prepare=mock_setup)
    runtime.start()
    wait_for(lambda: runtime.snapshot()["status"] == "ready")
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = SimpleNamespace(services=SimpleNamespace(agent=runtime), auth_token=MASTER)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = "http://%s:%s" % server.server_address
    try:
        yield runtime, base
    finally:
        server.shutdown()
        server.server_close()
        runtime.close()
        thread.join(3)


def raw(base, method, path, *, headers=None, body=None):
    host, port = base.removeprefix("http://").split(":")
    connection = http.client.HTTPConnection(host, int(port), timeout=8)
    sent = {"Content-Type": "application/json", **(headers or {})}
    connection.request(method, path, body=None if body is None else json.dumps(body), headers=sent)
    response = connection.getresponse()
    status = response.status
    response.read()
    connection.close()
    return status


def chat(runtime, base, conversation="chat-1", branch="main"):
    token = runtime.delegations.issue_credential(conversation, branch)
    return token, HttpAgentDelegation(base, token)


def test_executor_candidates_are_scoped_and_only_expose_ids(bridge, monkeypatch):
    runtime, base = bridge
    token, client = chat(runtime, base)
    monkeypatch.setattr(runtime, "snapshot", lambda: {
        "status": "ready", "modelRef": None, "configurationChanged": False,
        "executors": [
            dict(id=kind, adapter=adapter, enabled=enabled, installation="installed",
                 executable="private-path")
            for kind, adapter, enabled in (
                ("codex", True, True), ("cursor", False, True), ("claude", True, False)
            )
        ],
    })
    assert client.executor_ids() == ("codex",)
    runtime.delegations.revoke(token)
    assert not client.executor_ids()


def waiting_on_approval(runtime, tmp_path):
    """A role task blocked on an edit approval: no level asks before reading, manual asks before changing a file."""
    target = tmp_path / "outside.txt"
    target.write_text("x", encoding="utf-8")
    edit = {"path": str(target), "edits": [{"oldText": "x", "newText": "y"}]}
    plan = {"native": [{"callId": "e1", "tool": "edit", "arguments": edit}]}
    with runtime.role_service() as service:
        origin = service.bind_delegation_origin("chat-1", "main", source_turn_id="turn-1")
        client = service.bind(origin, profile_ids=("quick", "deep"))
        session = client.create_session(
            AgentSessionRequest(
                backend_id="mock", profile_id="quick", model_ref=runtime.snapshot()["modelRef"]
            )
        )
        return client.submit_task(
            AgentTaskRequest(
                request_id="approval",
                session_id=session.session_id,
                origin=origin,
                input={"text": "Read it."},
                context=[{"kind": "text", "source": "mock:plan", "text": json.dumps(plan)}],
                lifetime="origin-bound",
            )
        ).task_id


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/api/agent/delegations"),
        ("POST", "/api/agent/delegations"),
        ("GET", "/api/agent/delegations/deliveries"),
        ("POST", "/api/agent/delegations/deliveries/ad_x/ack"),
        ("POST", "/api/agent/delegations/at_x/answer"),
    ],
)
def test_delegation_routes_need_the_chat_credential(bridge, method, path):
    runtime, base = bridge
    token, _ = chat(runtime, base)
    body = {} if method == "POST" else None
    assert raw(base, method, path, body=body) == 403
    assert raw(base, method, path, body=body, headers={"X-Shinsekai-Bridge-Token": MASTER}) == 403
    forged = {"X-Shinsekai-Agent-Delegation": token + "x"}
    assert raw(base, method, path, body=body, headers=forged) == 403
    foreign = {"X-Shinsekai-Agent-Delegation": token, "Origin": "https://untrusted.example"}
    assert raw(base, method, path, body=body, headers=foreign) == 403


def test_the_credential_opens_no_other_route(bridge):
    runtime, base = bridge
    token, _ = chat(runtime, base)
    headers = {"X-Shinsekai-Agent-Delegation": token}
    assert raw(base, "GET", "/api/agent/tasks", headers=headers) == 403
    assert raw(base, "GET", "/api/agent/delegations/../tasks", headers=headers) == 403
    assert raw(base, "GET", "/api/agent/delegations/%2e%2e/tasks", headers=headers) == 403
    assert not is_agent_delegation_path("/api/agent/delegations/./x")
    assert is_agent_delegation_path("/api/agent/delegations/at_1/cancel")


def test_round_trip_results_and_an_idempotent_inbox(bridge, caplog):
    runtime, base = bridge
    caplog.set_level(logging.DEBUG)
    token, client = chat(runtime, base)
    receipt = client.request_agent(
        AgentDelegationRequest(task="Summarize the notes.", effort="light", request_id="r-1")
    )
    assert client.request_agent(
        AgentDelegationRequest(task="Summarize the notes.", effort="light", request_id="r-1")
    ).task_id == receipt.task_id
    task = wait_for(lambda: (item := client.get_agent_task(receipt.task_id)).status.is_terminal and item)
    assert task.status == "succeeded" and task.origin.kind == "roleplay"
    assert [item.task.task_id for item in client.list_agent_tasks().tasks] == [receipt.task_id]
    report = wait_for(lambda: client.read_deliveries())[0]
    assert (report.kind, report.root_task_id) == ("result", receipt.task_id)
    client.ack_delivery(report.delivery_id)
    client.ack_delivery(report.delivery_id)
    assert client.read_deliveries() == ()

    _, other = chat(runtime, base, branch="side")
    with pytest.raises(AgentRequestError) as failure:
        other.get_agent_task(receipt.task_id)
    assert failure.value.error.code == "AUTH_REQUIRED"
    with pytest.raises(AgentRequestError) as failure:
        other.ack_delivery(report.delivery_id)
    assert failure.value.error.code == "AUTH_REQUIRED"
    assert token not in caplog.text and token not in repr(client)


def test_role_cannot_approve_and_stale_answers_are_refused(bridge, tmp_path):
    runtime, base = bridge
    _, client = chat(runtime, base)
    task_id = waiting_on_approval(runtime, tmp_path)
    reminder = wait_for(lambda: [item for item in client.read_deliveries() if item.kind == "confirmation"])
    question_id = reminder[0].input_request.input_request_id
    assert client.list_agent_tasks().tasks[0].pending_input.input_request_id == question_id
    with pytest.raises(AgentRequestError) as failure:
        client.answer_agent_question(task_id, question_id, "yes")
    assert failure.value.error.code == "CONFIRMATION_REQUIRED"
    with pytest.raises(AgentRequestError) as failure:
        client.answer_agent_question(task_id, "an-older-question", "yes")
    assert failure.value.error.code == "INPUT_STALE"

    with pytest.raises(AgentRequestError) as failure:
        client.invalidate_origin(conversation_id="chat-2", branch_id="main", reason="x")
    assert failure.value.error.code == "AUTH_REQUIRED"
    client.invalidate_origin(conversation_id="chat-1", branch_id="main", reason="cleared")
    with runtime.access() as admin:
        assert wait_for(lambda: admin.get_task(task_id).status.is_terminal and admin.get_task(task_id))
        assert admin.get_task(task_id).status == "cancelled"
    assert client.read_deliveries() == () and client.list_agent_tasks().tasks == ()


def test_chat_side_client_comes_only_from_the_host_environment():
    assert agent_delegation_from_environment({}) is None
    assert agent_delegation_from_environment({DELEGATION_BASE_URL_ENV: "http://127.0.0.1:1"}) is None
    client = agent_delegation_from_environment(
        {DELEGATION_BASE_URL_ENV: "http://127.0.0.1:1/", DELEGATION_TOKEN_ENV: "secret-value"}
    )
    assert isinstance(client, HttpAgentDelegation) and "secret-value" not in repr(client)
    with pytest.raises(AgentRequestError) as failure:
        client.read_deliveries()
    assert failure.value.error.code == "BACKEND_UNAVAILABLE" and failure.value.error.retryable


def test_an_unknown_executor_comes_back_as_a_structured_refusal(bridge):
    runtime, base = bridge
    _, client = chat(runtime, base)
    for requires in (None, "app_tools"):
        with pytest.raises(AgentRequestError) as raised:
            client.request_agent(AgentDelegationRequest(task="Inspect.", executor="gone", requires=requires))
        assert raised.value.error.code == "CAPABILITY_UNSUPPORTED"
        assert raised.value.error.details == {"reason": "executor_unknown", "executor": "gone"}
    assert not client.list_agent_tasks().tasks
