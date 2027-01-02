"""Hidden plugin prompts (heartbeat / proactive) must reach the LLM only.

Regression: the heartbeat plugin injected ``[心跳·主动提问 ...]`` instructions
through ``register_user_input_trigger``; the host treated them as user input and
echoed the raw instruction into the dialog box and the visible history.
"""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.llm.llm_manager import LLMManager
from application.chat.host.history import _serialize_history_entries_from_messages
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.workers import LLMWorker
from core.chat_history.models import (
    is_real_user_turn_message,
    render_messages_to_ui_history,
)
from core.messaging.chat_turn_service import ChatTurnOptions, ChatTurnService
from plugin_system.host import service as plugin_host
from sdk.messages import PLUGIN_PROMPT_SOURCE, USER_INPUT_SOURCE, UserInputMessage
from test.mocks import MockLLMAdapter

pytestmark = pytest.mark.unit

HEARTBEAT_PROMPT = (
    "[心跳·主动提问 01:32，已安静 8 分钟] 请按当前角色口吻自然地问用户这个问题，"
    "不要解释心跳机制。"
)


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context as runtime_context

    saved = getattr(runtime_context, "_runtime", None)
    runtime_context._runtime = None
    yield
    runtime_context._runtime = saved


class _TriggerPluginManager:
    """Hands one trigger the host's emit callable and registers processors."""

    def __init__(self, processors=()) -> None:
        self.emit = None
        self._processors = list(processors)

    def wire_user_input(self, emit_user_text, processors) -> None:
        self.emit = emit_user_text
        processors.extend(self._processors)


def _wire(monkeypatch, *, sink=None, processors=()):
    manager = _TriggerPluginManager(processors)
    monkeypatch.setattr(plugin_host, "_plugin_manager", manager)
    queue: Queue = Queue()
    user_emit = plugin_host.wire_user_input_plugins(queue, sink=sink)
    return manager, queue, user_emit


def test_trigger_can_declare_hidden_source_explicitly(monkeypatch) -> None:
    manager, queue, _user_emit = _wire(monkeypatch)

    assert manager.emit(HEARTBEAT_PROMPT, source=PLUGIN_PROMPT_SOURCE) is True

    message = queue.get_nowait()
    assert message.text == HEARTBEAT_PROMPT
    assert message.source == PLUGIN_PROMPT_SOURCE


def test_trigger_text_without_source_stays_visible_whatever_its_prefix(monkeypatch) -> None:
    manager, queue, user_emit = _wire(monkeypatch)

    # The host keeps no per-plugin header list: only an explicit source hides text.
    manager.emit(HEARTBEAT_PROMPT)
    manager.emit("hello from a danmaku trigger", source="  ")
    user_emit("[心跳· typed by the user]")

    assert [queue.get_nowait().source for _ in range(3)] == [USER_INPUT_SOURCE] * 3


def test_hidden_plugin_prompts_skip_user_input_processors(monkeypatch) -> None:
    seen: list[str] = []

    def record_and_tag(text: str) -> str:
        seen.append(text)
        return f"{text} [processed]"

    def drop_everything(text: str) -> None:
        seen.append(f"drop:{text}")
        return None

    manager, queue, _user_emit = _wire(monkeypatch, processors=[record_and_tag])
    manager.emit("Ask the user how their day went.", source=PLUGIN_PROMPT_SOURCE)
    manager.emit("hi there")

    hidden = queue.get_nowait()
    assert (hidden.text, hidden.source) == ("Ask the user how their day went.", PLUGIN_PROMPT_SOURCE)
    visible = queue.get_nowait()
    assert (visible.text, visible.source) == ("hi there [processed]", USER_INPUT_SOURCE)
    assert seen == ["hi there"]

    # A processor that drops user text cannot swallow a hidden prompt either.
    seen.clear()
    delivered: list[tuple[str, dict]] = []
    manager, _queue, _user_emit = _wire(
        monkeypatch,
        sink=lambda text, **kwargs: delivered.append((text, kwargs)),
        processors=[drop_everything],
    )
    assert manager.emit("Nudge the user to take a break.", source=PLUGIN_PROMPT_SOURCE) is True
    assert manager.emit("typed text") is False
    assert delivered == [
        ("Nudge the user to take a break.", {"attachments": [], "source": PLUGIN_PROMPT_SOURCE}),
    ]
    assert seen == ["drop:typed text"]


def _run_turn(
    service: ChatTurnService, *, source: str = USER_INPUT_SOURCE, expires_at=None, ticket_id=None
) -> None:
    """What the LLM and presentation workers do with one delivered turn."""
    assert service.admit_dequeued(source=source, expires_at=expires_at, ticket_id=ticket_id)
    turn = service.begin_turn(source=source, expires_at=expires_at)
    service.mark_generation_complete(turn)
    service.mark_idle(turn)


def test_chat_turn_service_never_batches_or_interrupts_for_hidden_prompts(monkeypatch) -> None:
    delivered: list[tuple[str, dict]] = []
    interrupted = MagicMock()
    service = ChatTurnService(
        sink=lambda text, **kwargs: delivered.append((text, kwargs)),
        options=ChatTurnOptions(interrupt_enabled=True, batch_enabled=True, batch_idle_seconds=60),
        cancel_current=interrupted,
        clock=lambda: 100.0,
    )
    service.submit("user fragment")
    earlier_turn = service.begin_turn()
    manager, _queue, _user_emit = _wire(monkeypatch, sink=service.submit)

    manager.emit(HEARTBEAT_PROMPT, source=PLUGIN_PROMPT_SOURCE)

    # The hidden prompt waits behind the pending user batch instead of overtaking it.
    assert delivered == []
    assert service.batch_state().pending_messages == ("user fragment",)
    interrupted.assert_not_called()

    service.flush()
    service.mark_generation_complete(earlier_turn)
    service.mark_idle(earlier_turn)

    # Nor does it overtake the user's turn once that is delivered: it waits until that turn ends.
    assert delivered == [("user fragment", {})]
    _run_turn(service)
    heartbeat = (
        HEARTBEAT_PROMPT,
        {"attachments": [], "source": PLUGIN_PROMPT_SOURCE, "expires_at": 160.0, "ticket_id": 1},
    )
    assert delivered == [("user fragment", {}), heartbeat]

    manager.emit(HEARTBEAT_PROMPT, source=PLUGIN_PROMPT_SOURCE)
    assert len(delivered) == 2
    _run_turn(service, source=PLUGIN_PROMPT_SOURCE, expires_at=160.0, ticket_id=1)
    assert delivered[-1] == (HEARTBEAT_PROMPT, {**heartbeat[1], "ticket_id": 2})
    interrupted.assert_not_called()
    service.close()


def test_hidden_prompts_waiting_behind_a_batch_are_dropped_with_it() -> None:
    delivered: list[tuple[str, dict]] = []
    service = ChatTurnService(
        sink=lambda text, **kwargs: delivered.append((text, kwargs)),
        options=ChatTurnOptions(interrupt_enabled=False, batch_enabled=True, batch_idle_seconds=60),
    )
    service.submit("user fragment")
    service.submit(HEARTBEAT_PROMPT, source=PLUGIN_PROMPT_SOURCE)

    service.cancel_pending_batch()
    service.flush()

    assert delivered == []
    service.close()


def _make_runtime() -> AppRuntime:
    runtime = AppRuntime(
        config=MagicMock(),
        ui_update_manager=MagicMock(chat_history=[]),
        llm_manager=MagicMock(),
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=Queue(),
        dialog_queue=Queue(),
        presentation_queue=Queue(),
        text_processor=MagicMock(),
        opencc=SimpleNamespace(convert=lambda value: value),
    )
    runtime.config.config.api_config.is_streaming = False
    set_app_runtime(runtime)
    return runtime


def test_llm_worker_sends_hidden_prompt_without_ui_echo() -> None:
    runtime = _make_runtime()
    runtime.llm_manager.chat.return_value = '{"character_name":"Alice","speech":"Hi","sprite":"0"}'
    queue: Queue = Queue()
    queue.put(UserInputMessage(text=HEARTBEAT_PROMPT, source=PLUGIN_PROMPT_SOURCE))
    queue.put(None)

    LLMWorker(queue, runtime.dialog_queue).run()

    runtime.ui_update_manager.record_user_message.assert_not_called()
    runtime.ui_update_manager.post_notification.assert_not_called()
    assert runtime.ui_update_manager.chat_history == []
    call = runtime.llm_manager.chat.call_args
    assert HEARTBEAT_PROMPT in call.args[0]
    assert call.kwargs["user_source"] == PLUGIN_PROMPT_SOURCE
    assert runtime.dialog_queue.get_nowait().text == "Hi"


def test_hidden_prompt_is_kept_for_llm_but_excluded_from_visible_history() -> None:
    manager = LLMManager(adapter=MockLLMAdapter(responses=["ok"]), user_template="S")
    manager.chat(
        HEARTBEAT_PROMPT,
        user_source=PLUGIN_PROMPT_SOURCE,
        user_input_text=HEARTBEAT_PROMPT,
        history_turn_id="turn-heartbeat",
    )
    manager.add_message("assistant", '{"character_name":"Alice","speech":"Hi","sprite":"0"}')

    user_messages = [m for m in manager.messages if m.get("role") == "user"]
    assert user_messages and HEARTBEAT_PROMPT in user_messages[-1]["content"]
    assert user_messages[-1]["source"] == PLUGIN_PROMPT_SOURCE
    assert not is_real_user_turn_message(user_messages[-1])

    ui_rows = render_messages_to_ui_history(manager.messages)
    entries = _serialize_history_entries_from_messages(manager.messages)
    assert all("心跳" not in row for row in ui_rows)
    assert all("心跳" not in entry["text"] for entry in entries)
    assert not [entry for entry in entries if entry["role"] == "user"]
