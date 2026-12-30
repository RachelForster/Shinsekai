"""The stage's read-only task list: master token, current chat only, 503 without a runtime."""

from __future__ import annotations

import http.client
import json
import threading
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from application.agent.runtime import AgentRuntime
from core.chat_history.storage import session_id_for_history_path
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from sdk.agent import AgentDelegationRequest, AgentSessionRequest, AgentTaskRequest
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for

MASTER = "bridge-test-secret"
PATH = "/api/agent/chat/tasks"


def _serve(state):
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def request(path=PATH, *, headers=None, body=None):
        connection = http.client.HTTPConnection(*server.server_address, timeout=8)
        sent = {"X-Shinsekai-Bridge-Token": MASTER} if headers is None else headers
        if body is None:
            connection.request("GET", path, headers=sent)
        else:
            sent = {**sent, "Content-Type": "application/json"}
            connection.request("POST", path, body=json.dumps(body), headers=sent)
        response = connection.getresponse()
        data = json.loads(response.read() or b"null")
        connection.close()
        return response.status, data

    def stop():
        server.shutdown()
        server.server_close()
        thread.join(3)

    return request, stop


@pytest.fixture
def stage(tmp_path):
    runtime = AgentRuntime(ModelConfig(), tmp_path, prepare=mock_setup)
    runtime.start()
    wait_for(lambda: runtime.snapshot()["status"] == "ready")
    history = tmp_path / "history" / "session-1"
    state = SimpleNamespace(
        services=SimpleNamespace(agent=runtime),
        auth_token=MASTER,
        project_root_dir=str(tmp_path),
        chat_session={"historyPath": history.as_posix()},
    )
    request, stop = _serve(state)
    try:
        yield runtime, state, session_id_for_history_path(history), request
    finally:
        stop()
        runtime.close()


def _delegate(runtime, conversation, text):
    return runtime.delegate_task(
        conversation, "main", AgentDelegationRequest(task=text, effort="light")
    ).task_id


def test_lists_only_the_current_chat_tasks_with_their_origin(stage):
    runtime, _, conversation, request = stage
    mine = _delegate(runtime, conversation, "Look this up.")
    _delegate(runtime, "another-chat", "Not for this stage.")

    status, body = request()

    assert status == 200
    assert body["scope"] == {"conversationId": conversation, "branchId": "main"}
    assert [task["taskId"] for task in body["tasks"]] == [mine]
    origin = body["tasks"][0]["origin"]
    assert (origin["kind"], origin["conversationId"], origin["branchId"]) == (
        "roleplay",
        conversation,
        "main",
    )
    assert origin["chatInstanceId"] and "rootTaskId" in body["tasks"][0]


def test_without_a_chat_the_list_is_empty(stage):
    runtime, state, conversation, request = stage
    _delegate(runtime, conversation, "Look this up.")
    state.chat_session = {}
    assert request() == (200, {"scope": None, "tasks": [], "replay": False})


def test_the_route_needs_the_master_token_and_takes_no_query(stage):
    runtime, _, conversation, request = stage
    assert request(headers={})[0] == 403
    token = runtime.delegations.issue_credential(conversation, "main")
    assert request(headers={"X-Shinsekai-Agent-Delegation": token})[0] == 403
    assert request(PATH + "?limit=5")[0] == 400


def test_without_a_runtime_the_stage_hears_backend_unavailable(tmp_path):
    state = SimpleNamespace(
        services=SimpleNamespace(agent=None),
        auth_token=MASTER,
        project_root_dir=str(tmp_path),
        chat_session={"historyPath": (tmp_path / "history" / "s").as_posix()},
    )
    request, stop = _serve(state)
    try:
        status, body = request()
    finally:
        stop()
    assert status == 503
    assert body["errorCode"] == "BACKEND_UNAVAILABLE"


def _waiting_on_approval(runtime, conversation, target):
    """A role task blocked on changing a file: no level asks before reading, manual asks before editing."""
    edit = {"path": str(target), "edits": [{"oldText": "x", "newText": "y"}]}
    plan = {"native": [{"callId": "e1", "tool": "edit", "arguments": edit}]}
    with runtime.role_service() as service:
        origin = service.bind_delegation_origin(conversation, "main", source_turn_id="turn-1")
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


def test_a_card_answer_goes_through_the_user_input_route_only(stage, tmp_path):
    runtime, _, conversation, request = stage
    target = tmp_path / "outside.txt"
    target.write_text("x", encoding="utf-8")
    task_id = _waiting_on_approval(runtime, conversation, target)
    listed = wait_for(
        lambda: [
            task
            for task in request()[1]["tasks"]
            if task["taskId"] == task_id and task["status"] == "waiting_input"
        ]
    )
    assert listed[0]["origin"]["kind"] == "roleplay"
    events = request(f"/api/agent/tasks/{task_id}/events?afterSeq=0&limit=1000")[1]["events"]
    asked = [event for event in events if event["type"] == "input.requested"][-1]["payload"]
    answer = {"inputRequestId": asked["inputRequestId"], "value": False}
    token = runtime.delegations.issue_credential(conversation, "main")
    path = f"/api/agent/tasks/{task_id}/input"
    assert request(path, headers={"X-Shinsekai-Agent-Delegation": token}, body=answer)[0] == 403
    status, task = request(path, body=answer)
    assert status == 200 and task["taskId"] == task_id
    finished = wait_for(
        lambda: next(
            (
                item
                for item in request()[1]["tasks"]
                if item["taskId"] == task_id and item["status"] == "succeeded"
            ),
            None,
        )
    )
    assert finished["result"]["data"]["native"][0]["allowed"] is False
