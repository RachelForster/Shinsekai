"""``POST /api/agent/chat/tasks/{taskId}/replay``: only the user, only a finished task of the
running chat, handed to that chat process, which tells the result again once."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from application.chat.delegation.report_replay import REPLAY_MODE
from application.chat.runtime.commands import ChatCommandDispatcher
from core.chat_history.agent_report_store import ATTEMPT_PENDING, REPORT_HEARD, REPORT_OPEN
from frontend_bridge_core.chat_stream_ownership import format_ack_result
from frontend_bridge_core.transport.chat_commands import parse_chat_command
from sdk.agent import AgentDelegationRequest
from test.unit.application.agent.test_runtime import wait_for
from test.unit.application.test_turn_schedule_workers import _isolate_app_runtime  # noqa: F401 - autouse
from test.unit.frontend_bridge_core.agent_chat_process import bridge  # noqa: F401 - fixture
from test.unit.frontend_bridge_core.test_agent_chat_tasks_route import _waiting_on_approval

pytestmark = pytest.mark.unit


def _replay_path(task_id: str) -> str:
    return f"/api/agent/chat/tasks/{task_id}/replay"


class ChatStream:
    """The bridge's chat stream to one chat process: commands run there and come back acked."""

    def __init__(self, http_base: str, chat) -> None:
        self.http_base = http_base
        self.sent: list[dict] = []
        self.connected = True
        self.ack: dict | None = None  # an ack the chat process sends instead of running the command
        self._dispatcher = ChatCommandDispatcher(
            bindings=Mock(), config=None, llm_manager=None, runtime_asr=None, chat_turn_service=None,
            chat_history=[], last_user_message={}, presentation_queue=None,
            capability_commands=chat.capabilities.command_handlers(),
        )

    def send_command_and_wait_ack(self, session_id: str, command: dict, *, timeout: float = 5.0) -> dict:
        assert session_id == "stream-1" and timeout <= 5.0
        self.sent.append(json.loads(json.dumps(command)))
        if not self.connected:
            return format_ack_result(delivered=False)
        if self.ack is not None:
            return format_ack_result(delivered=True, ack=self.ack)
        result = self._dispatcher.execute(parse_chat_command(command))
        return format_ack_result(delivered=True, ack={
            "ok": result.ok, "error": result.error, "errorCode": result.error_code, "httpStatus": result.http_status,
        })


@pytest.fixture
def running(bridge):  # noqa: F811
    """A launched chat on the stream whose first task's result was told and heard."""
    chat = bridge.launch()
    stream = ChatStream(bridge.state.chat_stream.http_base, chat)
    bridge.state.chat_stream = stream
    bridge.state.chat_session = {**bridge.state.chat_session, "sessionId": "stream-1"}
    try:
        task_id = chat.delegate("Look this up.")
        bridge.finished(task_id)
        report = _received(chat, task_id)
        assert _take_turns(chat) == [f"{report.delivery_id}#1"]
        chat.capability.reporter._store.close_report(report.delivery_id, REPORT_HEARD, now_ms=1)  # it was told
        yield SimpleNamespace(bridge=bridge, chat=chat, stream=stream, task_id=task_id, report=report)
    finally:
        chat.close()


def _received(chat, task_id: str):
    """Let the chat poll until it holds ``task_id``'s result report."""
    store = chat.capability.reporter._store

    def stored():
        chat.capability.poller.step()
        return next((report for report in store.reports() if report.task_id == task_id), None)

    return wait_for(stored)


def _take_turns(chat) -> list[str]:
    """Play the input worker for every queued turn (nothing is said); their attempt keys."""
    service, queue, keys = chat.runtime.chat_turn_service, chat.runtime.user_input_queue, []
    while not queue.empty():
        item = queue.get_nowait()
        keys.append(item.turn_key)
        if service.admit_dequeued(source=item.source, expires_at=item.expires_at, ticket_id=item.ticket_id):
            turn = service.begin_turn(source=item.source, expires_at=item.expires_at)
            service.mark_generation_complete(turn)
            service.mark_idle(turn)
    return keys


def _attempts(running) -> list[tuple[str, str]]:
    store = running.chat.capability.reporter._store
    return [(a.mode, a.state) for a in store.attempts(running.report.delivery_id)]


def test_the_user_asks_once_and_the_chat_tells_it_again_once(running):
    bridge = running.bridge
    body, _tasks = bridge.listed()
    assert body["replay"] is True

    assert bridge.call("POST", _replay_path(running.task_id)) == (202, {"accepted": True})
    assert bridge.call("POST", _replay_path(running.task_id)) == (202, {"accepted": True})  # a double click

    (command, _again) = running.stream.sent
    assert command["type"] == "agent-report-replay"
    assert command["payload"] == {"taskId": running.task_id, "rootTaskId": running.task_id}
    assert _attempts(running)[1:] == [(REPLAY_MODE, ATTEMPT_PENDING)]  # one replay, not two
    running.chat.capability.poller.step()  # the chat schedules it like any report
    assert _take_turns(running.chat) == [f"{running.report.delivery_id}#2"]


def test_only_the_user_may_ask(running):
    bridge = running.bridge
    token = bridge.runtime.delegations.issue_credential(
        running.chat.scope["conversationId"], running.chat.scope["branchId"])
    assert bridge.call("POST", _replay_path(running.task_id), token=None)[0] == 403
    assert bridge.call("POST", _replay_path(running.task_id), token=token, header="X-Shinsekai-Agent-Delegation")[0] == 403
    assert running.stream.sent == []


def test_a_task_still_running_or_of_another_chat_is_refused_by_the_host(running, tmp_path):
    bridge = running.bridge
    other = bridge.runtime.delegate_task(
        "another-chat", "main", AgentDelegationRequest(task="Not for this stage.", effort="light")).task_id
    status, body = bridge.call("POST", _replay_path(other))
    assert (status, body["errorCode"]) == (400, "INVALID_REQUEST")

    target = tmp_path / "outside.txt"
    target.write_text("x", encoding="utf-8")
    waiting = _waiting_on_approval(bridge.runtime, running.chat.scope["conversationId"], target)
    status, body = bridge.call("POST", _replay_path(waiting))
    assert (status, body["errorCode"]) == (409, "agent_report_replay_unavailable")
    assert running.stream.sent == []


def test_the_chat_refuses_a_task_whose_result_it_never_heard(running):
    bridge = running.bridge
    unheard = running.chat.delegate("Look again.")
    bridge.finished(unheard)  # finished, but the chat has not polled its result yet

    status, body = bridge.call("POST", _replay_path(unheard))

    assert (status, body["errorCode"]) == (409, "agent_report_replay_unavailable")
    assert len(running.stream.sent) == 1


@pytest.mark.parametrize(
    ("ack", "expected"),
    [({"delivered": False}, (409, "chat_session_not_connected")),
     ({"timedOut": True}, (504, "chat_session_not_ready"))],
    ids=["gone", "no answer"],
)
def test_a_chat_that_does_not_answer_is_reported(running, ack, expected):
    if ack.get("delivered") is False:
        running.stream.connected = False
    else:
        running.stream.send_command_and_wait_ack = lambda *_a, **_k: format_ack_result(delivered=True, timed_out=True)
    status, body = running.bridge.call("POST", _replay_path(running.task_id))
    assert (status, body["errorCode"]) == expected


def test_during_a_history_replay_nothing_is_sent(running):
    running.bridge.state.chat_replay_service = SimpleNamespace(is_active=lambda: True)
    status, body = running.bridge.call("POST", _replay_path(running.task_id))
    assert (status, body["errorCode"]) == (400, "chat_replay_blocks_mutation")
    assert running.stream.sent == []


def test_without_a_running_chat_there_is_nothing_to_ask(running):
    bridge = running.bridge
    bridge.state.chat_session = {**bridge.state.chat_session, "sessionId": ""}  # the chat was stopped
    body, _tasks = bridge.listed()
    assert body["replay"] is False
    status, body = bridge.call("POST", _replay_path(running.task_id))
    assert (status, body["errorCode"]) == (409, "chat_session_not_connected")
    assert running.stream.sent == []


def test_a_result_not_told_yet_is_left_to_the_chat(running):
    store = running.chat.capability.reporter._store
    unheard = running.chat.delegate("Look again.")
    running.bridge.finished(unheard)
    open_report = _received(running.chat, unheard)
    assert open_report.status == REPORT_OPEN

    assert running.bridge.call("POST", _replay_path(unheard))[0] == 202
    assert [a.mode for a in store.attempts(open_report.delivery_id)] == ["auto"]
