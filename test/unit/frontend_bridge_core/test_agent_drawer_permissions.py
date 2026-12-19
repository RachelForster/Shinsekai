"""The assistant drawer's sessions pass the same host permission gate as quick/deep.

Sessions are created through the real bridge routes. The drawer route sends
text only, so the service used here turns a ``mock-plan:`` text into the mock
backend's scripted built-in tool calls; everything else is the production path.
"""

from __future__ import annotations

import http.client
import json
import threading
import time
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from application.agent.management import AgentService
from application.agent.runtime import AgentRuntime
from core.agent.storage import AgentStore
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from sdk.agent import AgentTextContext
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for

TOKEN = "bridge-test-secret"
PLAN_PREFIX = "mock-plan:"


class DrawerConfig(ModelConfig):
    """Main chat model only, and no authorized folders at all."""

    def __init__(self):
        self.config = SimpleNamespace(
            api_config=SimpleNamespace(max_context_tokens=8192),
            system_config=SimpleNamespace(agent_authorized_dirs=[]),
        )


class PlannedService(AgentService):
    def submit_task(self, client, request):
        text = request.input.text
        if text.startswith(PLAN_PREFIX):
            request = request.model_copy(
                update={
                    "context": (
                        AgentTextContext(text=text[len(PLAN_PREFIX) :], source="mock:plan"),
                    )
                }
            )
        return super().submit_task(client, request)


def _start_runtime(root):
    runtime = AgentRuntime(
        DrawerConfig(), root, prepare=mock_setup, service_factory=PlannedService
    )
    runtime.start()
    wait_for(lambda: runtime.snapshot()["status"] == "ready")
    return runtime


@pytest.fixture
def bridge(tmp_path):
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = SimpleNamespace(services=SimpleNamespace(agent=None), auth_token=TOKEN)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def request(method, path, body=None):
        connection = http.client.HTTPConnection(*server.server_address, timeout=8)
        connection.request(
            method,
            path,
            body=None if body is None else json.dumps(body),
            headers={"Content-Type": "application/json", "X-Shinsekai-Bridge-Token": TOKEN},
        )
        response = connection.getresponse()
        data = json.loads(response.read())
        connection.close()
        return response.status, data

    def use(runtime):
        server.state.services.agent = runtime

    try:
        yield SimpleNamespace(request=request, use=use)
    finally:
        runtime = server.state.services.agent
        server.shutdown()
        server.server_close()
        if runtime is not None:
            runtime.close()
        thread.join(3)


@pytest.fixture
def private(tmp_path):
    folder = tmp_path / "private"
    folder.mkdir()
    (folder / "secret.txt").write_bytes(b"TOP-SECRET\n")
    return folder


def _plan(private, prefix="s"):
    return {
        "native": [
            {"callId": f"{prefix}-r", "tool": "read", "arguments": {"path": str(private / "secret.txt")}},
            {
                "callId": f"{prefix}-w",
                "tool": "write",
                "arguments": {"path": str(private / "new.txt"), "content": "written"},
            },
            {"callId": f"{prefix}-x", "tool": "bash", "arguments": {"command": "echo hi"}},
        ]
    }


def _submit(bridge, session_id, plan, request_id):
    status, receipt = bridge.request(
        "POST",
        f"/api/agent/sessions/{session_id}/tasks",
        {"requestId": request_id, "text": PLAN_PREFIX + json.dumps(plan)},
    )
    assert status == 202, receipt
    return receipt["taskId"]


def _pending(bridge, task_id):
    task = bridge.request("GET", f"/api/agent/tasks/{task_id}")[1]
    if task["status"] != "waiting_input":
        return None
    events = bridge.request("GET", f"/api/agent/tasks/{task_id}/events?afterSeq=0&limit=1000")[1]
    requested = [event["payload"] for event in events["events"] if event["type"] == "input.requested"]
    resolved = sum(event["type"] == "input.resolved" for event in events["events"])
    return requested[-1] if len(requested) > resolved else None


def _run_declining(bridge, task_id):
    """Decline every card through the input route; return the cards and the final task."""
    cards, deadline = [], time.monotonic() + 15
    while time.monotonic() < deadline:
        task = bridge.request("GET", f"/api/agent/tasks/{task_id}")[1]
        if task["status"] in {"succeeded", "failed", "cancelled", "interrupted"}:
            return cards, task
        card = _pending(bridge, task_id)
        if card and card["inputRequestId"] not in {item["inputRequestId"] for item in cards}:
            cards.append(card)
            status, _ = bridge.request(
                "POST",
                f"/api/agent/tasks/{task_id}/input",
                {"inputRequestId": card["inputRequestId"], "value": False},
            )
            assert status == 200
        time.sleep(0.02)
    raise AssertionError("Agent task did not finish")


def _assert_nothing_happened(task, private):
    steps = task["result"]["data"]["native"]
    assert [step["allowed"] for step in steps] == [False, False, False]
    assert "TOP-SECRET" not in json.dumps(task)
    assert not (private / "new.txt").exists()


def test_drawer_session_asks_and_a_refusal_stops_the_call(bridge, tmp_path, private):
    runtime = _start_runtime(tmp_path)
    bridge.use(runtime)
    status, session = bridge.request("POST", "/api/agent/sessions", {})
    assert status == 201 and session["profileId"] == "basic"
    task_id = _submit(bridge, session["sessionId"], _plan(private), "drawer-1")
    cards, task = _run_declining(bridge, task_id)
    # No authorized folder: reading, writing and running a command all ask first.
    assert [card["messageKey"] for card in cards] == [
        "agent.confirm.readOutside",
        "agent.confirm.writeOutside",
        "agent.confirm.execute",
    ]
    assert task["status"] == "succeeded"
    assert task["result"]["data"]["execution"]["toolGate"] is True
    _assert_nothing_happened(task, private)


def test_drawer_session_stays_gated_after_a_restart(bridge, tmp_path, private):
    runtime = _start_runtime(tmp_path)
    bridge.use(runtime)
    session = bridge.request("POST", "/api/agent/sessions", {})[1]
    runtime.close()
    runtime = _start_runtime(tmp_path)  # Rebuilt from the same database.
    bridge.use(runtime)
    task_id = _submit(bridge, session["sessionId"], _plan(private, "after"), "drawer-2")
    cards, task = _run_declining(bridge, task_id)
    assert [card["messageKey"] for card in cards] == [
        "agent.confirm.readOutside",
        "agent.confirm.writeOutside",
        "agent.confirm.execute",
    ]
    assert task["result"]["data"]["execution"]["toolGate"] is True
    _assert_nothing_happened(task, private)


def test_drawer_session_saved_before_the_gate_cannot_write_or_run(bridge, tmp_path, private):
    runtime = _start_runtime(tmp_path)
    bridge.use(runtime)
    session = bridge.request("POST", "/api/agent/sessions", {})[1]
    runtime.close()
    # Rewrite the session as an older version saved it: no permission schema, no gate.
    store = AgentStore(tmp_path / "agent.sqlite")
    record = store.get("session", session["sessionId"])
    legacy = {
        key: value
        for key, value in record["profile"].items()
        if key not in ("permissionSchema", "sideEffects")
    }
    store.put("session", session["sessionId"], {**record, "profile": {**legacy, "toolGate": False, "nativeTools": None}})
    store.close()
    runtime = _start_runtime(tmp_path)
    bridge.use(runtime)
    task_id = _submit(bridge, session["sessionId"], _plan(private, "legacy"), "drawer-3")
    cards, task = _run_declining(bridge, task_id)
    # The old conversation still opens; reading asks, writing and commands are off.
    assert [card["messageKey"] for card in cards] == ["agent.confirm.readOutside"]
    assert task["status"] == "succeeded"
    assert task["result"]["data"]["execution"]["toolGate"] is True
    steps = task["result"]["data"]["native"]
    assert "new conversation" in steps[1]["reason"] and "new conversation" in steps[2]["reason"]
    _assert_nothing_happened(task, private)
