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
from plugin_system.host.user_input import resolve_trigger_source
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


HEARTBEAT_PLUGIN_ID = "io.github.hard_to_tell.heartbeat_companion"


class _TriggerPluginManager:
    """Wires one heartbeat trigger and one danmaku-style trigger."""

    def __init__(self) -> None:
        self.emit = None
        self.danmaku_emit = None

    def wire_user_input(self, emit_user_text, processors, *, emit_for_plugin=None) -> None:
        self.emit = emit_for_plugin(HEARTBEAT_PLUGIN_ID)
        self.danmaku_emit = emit_for_plugin("example.danmaku")


def _wire(monkeypatch, *, sink=None):
    manager = _TriggerPluginManager()
    monkeypatch.setattr(plugin_host, "_plugin_manager", manager)
    queue: Queue = Queue()
    user_emit = plugin_host.wire_user_input_plugins(queue, sink=sink)
    return manager, queue, user_emit


def test_legacy_heartbeat_trigger_text_is_tagged_as_hidden_plugin_prompt(monkeypatch) -> None:
    manager, queue, _user_emit = _wire(monkeypatch)

    assert manager.emit(HEARTBEAT_PROMPT) is True

    message = queue.get_nowait()
    assert message.text == HEARTBEAT_PROMPT
    assert message.source == PLUGIN_PROMPT_SOURCE


@pytest.mark.parametrize("plugin_id", [HEARTBEAT_PLUGIN_ID, "shinsekai_heartbeat"])
def test_legacy_header_is_trusted_from_every_heartbeat_plugin_id(plugin_id) -> None:
    assert resolve_trigger_source(HEARTBEAT_PROMPT, plugin_id=plugin_id) == PLUGIN_PROMPT_SOURCE
    assert resolve_trigger_source(HEARTBEAT_PROMPT, plugin_id="example.danmaku") == USER_INPUT_SOURCE


def test_trigger_can_declare_hidden_source_explicitly(monkeypatch) -> None:
    manager, queue, _user_emit = _wire(monkeypatch)

    manager.emit("Ask the user how their day went.", source=PLUGIN_PROMPT_SOURCE)

    assert queue.get_nowait().source == PLUGIN_PROMPT_SOURCE


def test_trigger_forwarding_real_user_text_stays_visible(monkeypatch) -> None:
    manager, queue, user_emit = _wire(monkeypatch)

    manager.emit("hello from the heartbeat plugin without a header")
    # Another plugin forwarding genuine user text keeps it visible, even with the header.
    manager.danmaku_emit(HEARTBEAT_PROMPT)
    user_emit("[心跳· typed by the user]")

    assert queue.get_nowait().source == USER_INPUT_SOURCE
    assert queue.get_nowait().source == USER_INPUT_SOURCE
    # Text the user submits directly is never reclassified, whatever it contains.
    assert queue.get_nowait().source == USER_INPUT_SOURCE


def test_trigger_source_resolution_prefers_explicit_value() -> None:
    heartbeat = {"plugin_id": HEARTBEAT_PLUGIN_ID}
    assert resolve_trigger_source(HEARTBEAT_PROMPT, **heartbeat) == PLUGIN_PROMPT_SOURCE
    assert resolve_trigger_source("  " + HEARTBEAT_PROMPT, **heartbeat) == PLUGIN_PROMPT_SOURCE
    assert resolve_trigger_source(HEARTBEAT_PROMPT, USER_INPUT_SOURCE, **heartbeat) == USER_INPUT_SOURCE
    assert resolve_trigger_source("hello", **heartbeat) == USER_INPUT_SOURCE
    assert resolve_trigger_source(HEARTBEAT_PROMPT) == USER_INPUT_SOURCE
    assert resolve_trigger_source(HEARTBEAT_PROMPT, plugin_id="example.danmaku") == USER_INPUT_SOURCE


def test_registry_remembers_which_plugin_registered_each_trigger() -> None:
    from sdk.register.registry import PluginCapabilityRegistry

    registry = PluginCapabilityRegistry()
    registry.set_settings_ui_plugin_context(HEARTBEAT_PLUGIN_ID, "1.0")
    registry.register_user_input_trigger(lambda emit: None)
    registry.clear_settings_ui_plugin_context()
    registry.register_user_input_trigger(lambda emit: None)

    assert registry.user_input_trigger_owners == [HEARTBEAT_PLUGIN_ID, ""]


def test_chat_turn_service_never_batches_or_interrupts_for_hidden_prompts(monkeypatch) -> None:
    delivered: list[tuple[str, dict]] = []
    interrupted = MagicMock()
    service = ChatTurnService(
        sink=lambda text, **kwargs: delivered.append((text, kwargs)),
        options=ChatTurnOptions(interrupt_enabled=True, batch_enabled=True, batch_idle_seconds=60),
        cancel_current=interrupted,
    )
    service.submit("user fragment")
    service.begin_turn()
    manager, _queue, _user_emit = _wire(monkeypatch, sink=service.submit)

    manager.emit(HEARTBEAT_PROMPT)

    # The hidden prompt waits behind the pending user batch instead of overtaking it.
    assert delivered == []
    assert service.batch_state().pending_messages == ("user fragment",)
    interrupted.assert_not_called()

    service.flush()

    assert delivered == [
        ("user fragment", {}),
        (HEARTBEAT_PROMPT, {"attachments": [], "source": PLUGIN_PROMPT_SOURCE}),
    ]
    manager.emit(HEARTBEAT_PROMPT)
    assert delivered[-1] == (HEARTBEAT_PROMPT, {"attachments": [], "source": PLUGIN_PROMPT_SOURCE})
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
