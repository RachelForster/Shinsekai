"""A bridge with a real Agent runtime and a launched role chat that delegates through it.

The host prepares the launch like ``launch_preparation`` (``grant_delegation``); the chat
process side is its delegation capability wired from that launch environment, with the
real HTTP delegation client calling back into the bridge.
"""

from __future__ import annotations

import http.client
import json
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.agent.runtime import AgentRuntime
from application.chat.capabilities.agent_delegation import AgentDelegationSessionCapability
from application.chat.capabilities.pipeline import SessionCapabilitySet
from application.chat.host.delegation_launch import grant_delegation
from application.chat.host.ports import LaunchPlan
from application.chat.runtime.history_edit_guard import HistoryEditGuards
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
from core.chat_history.storage import close_session_store
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.transport.agent_delegation_http import agent_delegation_from_environment
from sdk.agent import AgentDelegationRequest
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for
from test.unit.application.test_turn_schedule_workers import Clock, _runtime

MASTER = "bridge-test-secret"


class _Tools:
    def register_function(self, function, *, name, **_kwargs) -> None:
        pass

    def unregister_function(self, name: str) -> None:
        pass


def write_branches(history: Path, active: str) -> None:
    """The legacy conversation tree; its active branch is the one a launch delegates from."""
    history.mkdir(parents=True, exist_ok=True)
    tree = {"activeBranchId": active, "branches": [{"id": "main"}, {"id": "branch-2"}], "counter": 2, "version": 1}
    (history / "branches.json").write_text(json.dumps(tree), encoding="utf-8")


class ChatProcess:
    """One launched chat: its delegation capability, wired from the launch environment."""

    def __init__(self, history: str, environment: dict[str, str]) -> None:
        client = agent_delegation_from_environment(environment)
        assert client is not None
        self.history = history
        self.runtime = _runtime(Clock(0.0))
        llm = SimpleNamespace(tools_manager=_Tools(), get_messages=list, hook_dispatcher=None)
        self.capability = AgentDelegationSessionCapability()
        self.capabilities = SessionCapabilitySet((self.capability,))
        args = SimpleNamespace(history=history, player_character="")
        config = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(ui_language="en")))
        self.capabilities.on_llm_ready(SimpleNamespace(llm_manager=llm, args=args, config=config))
        self.capabilities.configure_session_runtime(SimpleNamespace(
            args=args, config=config, startup=SimpleNamespace(llm_manager=llm),
            transport=SimpleNamespace(agent_delegation=client), chat_turn_service=self.runtime.chat_turn_service,
            app_runtime=self.runtime,
        ))
        self._listeners: list = []
        dispatcher = SimpleNamespace(add_history_mutated_listener=self._listeners.append,
                                     history_edit_guards=HistoryEditGuards())
        self.capabilities.bind_streaming_session(SimpleNamespace(
            bindings=SimpleNamespace(command_dispatcher=dispatcher), app_runtime=self.runtime))

    @property
    def scope(self) -> dict[str, str]:
        """What this chat recorded when it was wired: the pair it polls and invalidates with."""
        return {
            "conversationId": self.capability.poller._conversation_id,
            "branchId": self.capability.reporter.branch_id,
        }

    def delegate(self, text: str) -> str:
        receipt = self.runtime.agent_requester.request_agent(AgentDelegationRequest(task=text, effort="light"))
        return receipt.task_id

    def revert(self) -> None:
        """What the command dispatcher tells the capability; the poller then tells the host."""
        for listener in self._listeners:
            listener("revert")
        self.capability.poller.step()

    def close(self) -> None:
        self.capabilities.on_shutdown()
        close_session_store(self.history)


class Bridge:
    """The bridge state and an HTTP helper for ``/api/agent`` calls with the master token."""

    def __init__(self, runtime: AgentRuntime, state, address, history: Path) -> None:
        self.runtime, self.state, self.address, self.history = runtime, state, address, history

    def call(self, method: str, path: str, *, token: str | None = MASTER, header: str = "X-Shinsekai-Bridge-Token"):
        connection = http.client.HTTPConnection(*self.address, timeout=8)
        headers = {header: token} if token else {}
        body = None
        if method == "POST":
            body, headers = b"{}", {**headers, "Content-Type": "application/json"}
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        data = json.loads(response.read() or b"null")
        connection.close()
        return response.status, data

    def listed(self) -> tuple[dict, dict[str, dict]]:
        status, body = self.call("GET", "/api/agent/chat/tasks")
        assert status == 200
        return body, {task["taskId"]: task for task in body["tasks"]}

    def launch(self) -> ChatProcess:
        """The host prepares a launch the way ``launch_preparation`` does, then the chat starts."""
        launched = str(self.history.resolve())
        plan = LaunchPlan(
            command=["main.py"], cwd=Path("."),
            environment={CHAT_LAUNCH_CONFIG_ENV: json.dumps({"history": launched})},
        )
        return ChatProcess(launched, grant_delegation(self.state, plan).environment)

    def finished(self, task_id: str):
        def done():
            with self.runtime.access() as client:
                task = client.get_task(task_id)
            return task if task.status.is_terminal else None

        return wait_for(done)


@pytest.fixture
def bridge(tmp_path):
    runtime = AgentRuntime(ModelConfig(), tmp_path, prepare=mock_setup)
    runtime.start()
    wait_for(lambda: runtime.snapshot()["status"] == "ready")
    history = tmp_path / "history" / "session-1"
    write_branches(history, "main")
    state = SimpleNamespace(
        services=SimpleNamespace(agent=runtime),
        auth_token=MASTER,
        project_root_dir=str(tmp_path),
        chat_session={"historyPath": history.as_posix()},
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    state.chat_stream = SimpleNamespace(http_base="http://%s:%d" % server.server_address)
    try:
        yield Bridge(runtime, state, server.server_address, history)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(3)
        runtime.close()


__all__ = ["Bridge", "ChatProcess", "MASTER", "bridge", "write_branches"]
