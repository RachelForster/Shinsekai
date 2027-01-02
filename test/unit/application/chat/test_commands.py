from __future__ import annotations

from copy import copy
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest

from application.chat.runtime.commands import (
    ChatCommandBindings,
    ChatCommandDispatcher,
    ChatCommandRequest,
    ChatCommandUiBindings,
)
from core.messaging.chat_turn_service import ChatTurnOptions


@dataclass
class _ApiConfig:
    interrupt_enabled: bool = False
    is_batch_input_enabled: bool = False
    batch_input_timeout: float = 5.0

    def model_copy(self, *, deep: bool = False) -> _ApiConfig:
        return copy(self)


@dataclass
class _SystemConfig:
    voice_language: str = "en"

    def model_copy(self, *, deep: bool = False) -> _SystemConfig:
        return copy(self)


class _TurnService:
    def __init__(self) -> None:
        self.options = ChatTurnOptions()
        self.calls: list[tuple[str, object]] = []

    def update_options(self, options: ChatTurnOptions) -> None:
        self.options = options
        self.calls.append(("update", options))

    def input_changed(self, **state: object) -> None:
        self.calls.append(("input", state))

    def flush(self) -> None:
        self.calls.append(("flush", None))

    def cancel_pending_batch(self) -> None:
        self.calls.append(("cancel", None))


class _LlmManager:
    def __init__(self, messages: list[dict[str, Any]] | None = None) -> None:
        self.messages = list(messages or [])
        self.stripped = False

    def get_messages(self) -> list[dict[str, Any]]:
        return self.messages

    def set_messages(self, messages: list[dict[str, Any]]) -> None:
        self.messages = messages

    def clear_messages(self) -> None:
        self.messages.clear()

    def _strip_orphaned_tool_calls(self) -> None:
        self.stripped = True


@pytest.fixture
def command_runtime() -> SimpleNamespace:
    submitted: list[tuple[str, dict[str, object]]] = []
    notifications: list[str] = []
    ui_calls: list[tuple[str, object]] = []
    confirmations: list[tuple[str, str]] = []

    def submit_text(text: str, **kwargs: object) -> bool:
        submitted.append((text, kwargs))
        return True

    def resolve_confirmation(confirmation_id: str, action: str) -> bool:
        confirmations.append((confirmation_id, action))
        return True

    def translate(key: str, **kwargs: object) -> str:
        return f"{key}:{kwargs.get('lang', '')}"

    config = SimpleNamespace(
        config=SimpleNamespace(
            api_config=_ApiConfig(),
            system_config=_SystemConfig(),
        ),
        save_system_config=Mock(),
    )
    llm_manager = _LlmManager()
    runtime_asr = SimpleNamespace(
        pause_for_turn=Mock(),
        user_pause=Mock(),
        user_resume=Mock(),
    )
    turn_service = _TurnService()
    persist_history = Mock()
    replay_media = Mock()
    tts_manager = SimpleNamespace(set_language=Mock())
    shutdown = Mock()
    dispatcher = ChatCommandDispatcher(
        bindings=ChatCommandBindings(
            submit_text=submit_text,
            can_submit_text=lambda: True,
            shutdown_session=shutdown,
            resolve_tool_confirmation=resolve_confirmation,
            ui=ChatCommandUiBindings(
                clear_options=lambda: ui_calls.append(("clear-options", None)),
                sync_history=lambda: ui_calls.append(("sync-history", None)),
                notify=notifications.append,
                clear_tool_confirmation=lambda value: ui_calls.append(
                    ("clear-confirmation", value)
                ),
                handle_playback_signal=lambda *values: ui_calls.append(
                    ("playback", values)
                ),
                skip_speech=lambda: ui_calls.append(("skip", None)),
            ),
            translate=translate,
            persist_history=persist_history,
            replay_media=replay_media,
        ),
        config=config,
        llm_manager=llm_manager,
        runtime_asr=runtime_asr,
        chat_turn_service=turn_service,
        chat_history=[],
        last_user_message={},
        presentation_queue=SimpleNamespace(put=Mock()),
        history_presenter=object(),
        tts_manager=tts_manager,
    )
    return SimpleNamespace(
        dispatcher=dispatcher,
        submitted=submitted,
        notifications=notifications,
        ui_calls=ui_calls,
        confirmations=confirmations,
        config=config,
        llm_manager=llm_manager,
        runtime_asr=runtime_asr,
        turn_service=turn_service,
        persist_history=persist_history,
        replay_media=replay_media,
        tts_manager=tts_manager,
        shutdown=shutdown,
    )


def _execute(runtime: SimpleNamespace, command_type: str, payload: object = None):
    return runtime.dispatcher.execute(ChatCommandRequest(command_type, payload))


def test_dispatches_close_send_message_and_option_commands(command_runtime) -> None:
    runtime = command_runtime

    assert _execute(runtime, "close-session").ok
    assert _execute(
        runtime,
        "send-message",
        {"text": "hello", "attachments": [{"path": "a.png"}]},
    ).ok
    assert _execute(runtime, "submit-option", "choice A").ok
    assert _execute(
        runtime,
        "submit-option",
        {
            "kind": "tool-confirmation",
            "confirmationId": "confirmation-1",
            "action": "CONFIRM",
        },
    ).ok

    runtime.shutdown.assert_called_once_with()
    assert runtime.runtime_asr.pause_for_turn.call_count == 2
    assert runtime.submitted == [
        (
            "hello",
            {"attachments": [{"path": "a.png"}], "notify_key": None},
        ),
        ("choice A", {}),
    ]
    assert runtime.confirmations == [("confirmation-1", "confirm")]
    assert ("clear-confirmation", "confirmation-1") in runtime.ui_calls


def test_dispatches_turn_input_asr_and_speech_commands(command_runtime) -> None:
    runtime = command_runtime

    assert _execute(
        runtime,
        "update-turn-options",
        {
            "interruptEnabled": True,
            "batchEnabled": True,
            "batchIdleSeconds": 1.5,
        },
    ).ok
    assert _execute(
        runtime,
        "chat-input-state",
        {"hasText": True, "composing": False},
    ).ok
    for command_type in (
        "flush-input-batch",
        "cancel-input-batch",
        "pause-asr",
        "resume-asr",
        "skip-speech",
        "dialog-advance",
    ):
        assert _execute(runtime, command_type).ok

    assert runtime.turn_service.options == ChatTurnOptions(
        interrupt_enabled=True,
        batch_enabled=True,
        batch_idle_seconds=1.5,
    )
    assert runtime.config.config.api_config.interrupt_enabled is True
    assert runtime.config.config.api_config.is_batch_input_enabled is True
    assert runtime.config.config.api_config.batch_input_timeout == 1.5
    assert (
        "input",
        {"has_text": True, "composing": False},
    ) in runtime.turn_service.calls
    assert ("flush", None) in runtime.turn_service.calls
    assert ("cancel", None) in runtime.turn_service.calls
    runtime.runtime_asr.user_pause.assert_called_once_with()
    runtime.runtime_asr.user_resume.assert_called_once_with()
    assert runtime.ui_calls.count(("skip", None)) == 2


def test_dispatches_hold_to_talk_commands(command_runtime):
    runtime = command_runtime
    runtime.runtime_asr.begin_hold = Mock()
    runtime.runtime_asr.finish_hold = Mock()
    assert _execute(runtime, "begin-asr-hold").ok
    assert _execute(runtime, "finish-asr-hold").ok
    assert _execute(runtime, "cancel-asr-hold").ok
    runtime.runtime_asr.begin_hold.assert_called_once_with()
    assert runtime.runtime_asr.finish_hold.call_count == 2
    runtime.runtime_asr.finish_hold.assert_any_call()
    runtime.runtime_asr.finish_hold.assert_any_call(cancel=True)


def test_validates_and_dispatches_audio_playback_signal(command_runtime) -> None:
    runtime = command_runtime

    result = _execute(
        runtime,
        "audio-playback-signal",
        {
            "playbackId": "playback-1",
            "rendererId": "renderer-1",
            "state": "finished",
            "error": "",
        },
    )

    assert result.ok
    assert runtime.ui_calls[-1] == (
        "playback",
        ("playback-1", "finished", "", "renderer-1"),
    )


def test_reroll_removes_last_turn_and_resubmits_canonical_payload(
    command_runtime,
) -> None:
    runtime = command_runtime
    runtime.dispatcher.chat_history.extend(
        [
            "<p><b>你</b>：hello [image: old.png]</p>",
            "<p><b style='color:#fff'>Alice</b>：reply</p>",
        ]
    )
    runtime.llm_manager.messages.extend(
        [
            {
                "role": "user",
                "content": "rendered",
                "input_text": "hello",
                "attachments": [{"path": "old.png"}],
            },
            {"role": "assistant", "content": "reply"},
        ]
    )

    result = _execute(runtime, "reroll")

    assert result.ok
    assert runtime.dispatcher.chat_history == []
    assert runtime.llm_manager.messages == []
    assert runtime.llm_manager.stripped is True
    assert runtime.submitted == [
        (
            "hello",
            {
                "attachments": [{"path": "old.png"}],
                "ignore_unavailable_attachments": True,
                "notify_key": None,
            },
        )
    ]
    assert runtime.ui_calls[:2] == [
        ("clear-options", None),
        ("sync-history", None),
    ]
    assert runtime.notifications == ["main.notify_reroll:"]


def test_clear_history_owns_storage(
    monkeypatch, command_runtime
) -> None:
    runtime = command_runtime
    calls: list[tuple[str, object]] = []
    runtime.dispatcher.history_argument = "session.json"
    monkeypatch.setattr(
        "application.chat.runtime.commands.chat_history_active_path",
        lambda value: Path("resolved") / value,
    )
    monkeypatch.setattr(
        "application.chat.runtime.commands.remove_chat_history_storage",
        lambda value: calls.append(("remove", value)),
    )
    monkeypatch.setattr(
        "application.chat.runtime.commands.clear_chat_history",
        lambda path, queue, manager: calls.append(("clear", path)),
    )

    result = _execute(runtime, "clear-history")

    assert result.ok
    assert ("cancel", None) in runtime.turn_service.calls
    assert calls == [
        ("remove", "session.json"),
        ("clear", str(Path("resolved") / "session.json")),
    ]
    assert runtime.ui_calls[-2:] == [
        ("clear-options", None),
        ("sync-history", None),
    ]


def test_changes_voice_language_and_persists_config(command_runtime) -> None:
    runtime = command_runtime

    result = _execute(runtime, "change-voice-language", " JA ")

    assert result.ok
    runtime.tts_manager.set_language.assert_called_once_with("ja")
    assert runtime.config.config.system_config.voice_language == "ja"
    runtime.config.save_system_config.assert_called_once_with()
    assert runtime.notifications == [
        "desktop.notify_voice_language:desktop.voice_lang.ja:"
    ]


def test_changes_voice_language_to_auto_and_persists(command_runtime) -> None:
    runtime = command_runtime

    result = _execute(runtime, "change-voice-language", "auto")

    assert result.ok
    runtime.tts_manager.set_language.assert_called_once_with("auto")
    assert runtime.config.config.system_config.voice_language == "auto"
    runtime.config.save_system_config.assert_called_once_with()
    assert runtime.notifications == [
        "desktop.notify_voice_language:desktop.voice_lang.auto:"
    ]


@pytest.mark.parametrize("locale", ("zh_CN", "en", "ja"))
def test_voice_language_notification_resolves_in_all_locales(locale: str) -> None:
    from i18n import tr_in_bundle

    for code in ("auto", "en", "zh", "ja", "yue"):
        label_key = f"desktop.voice_lang.{code}"
        label = tr_in_bundle(label_key, locale)
        assert label != label_key
        notice = tr_in_bundle("desktop.notify_voice_language", locale, lang=label)
        assert notice != "desktop.notify_voice_language"
        assert label in notice


def test_reverts_history_inside_application(monkeypatch, command_runtime) -> None:
    runtime = command_runtime
    revert = Mock()
    monkeypatch.setattr("application.chat.runtime.commands.revert_chat_history", revert)

    result = _execute(runtime, "revert-history", "2")

    assert result.ok
    revert.assert_called_once_with(
        2,
        llm_manager=runtime.llm_manager,
        hist=runtime.dispatcher.chat_history,
        window=runtime.dispatcher.history_presenter,
    )
    assert runtime.turn_service.calls[-1] == ("cancel", None)
    runtime.replay_media.assert_called_once_with(runtime.llm_manager.get_messages())
    runtime.persist_history.assert_not_called()
    assert runtime.ui_calls[-2:] == [
        ("clear-options", None),
        ("sync-history", None),
    ]


@pytest.mark.parametrize("command", ["fork-history", "switch-branch", "rename-branch"])
def test_rejects_removed_chat_branch_commands(command_runtime, command) -> None:
    assert not _execute(command_runtime, command).ok


@pytest.mark.parametrize(
    ("command_type", "payload", "error"),
    [
        ("unknown", None, "未知实时聊天命令"),
        ("submit-option", {"unexpected": True}, "must be a string"),
        (
            "update-turn-options",
            {"interruptEnabled": True, "batchEnabled": True, "batchIdleSeconds": 0.1},
            "between 0.3 and 120",
        ),
        ("audio-playback-signal", {}, "signal is invalid"),
        ("change-voice-language", "", "语音语言不能为空"),
    ],
)
def test_returns_failed_result_and_notifies_for_invalid_commands(
    command_runtime,
    command_type: str,
    payload: object,
    error: str,
) -> None:
    result = _execute(command_runtime, command_type, payload)

    assert result.ok is False
    assert error in result.error
    assert command_runtime.notifications == [result.error]


def test_submit_option_runs_user_input_interceptors_and_skips_submit_text(
    command_runtime,
) -> None:
    runtime = command_runtime
    intercepted: list[tuple[str, list[dict[str, object]]]] = []

    def _interceptor(text: str, attachments: list[dict[str, object]]) -> tuple[bool, str | None]:
        intercepted.append((text, attachments))
        return True, None

    runtime.dispatcher.add_user_input_interceptor(_interceptor)

    result = _execute(runtime, "submit-option", "开始")

    assert result.ok is True
    assert intercepted == [("开始", [])]
    runtime.runtime_asr.pause_for_turn.assert_called_once_with()
    assert runtime.submitted == []


def test_dispatches_client_audio_source_and_disconnect_pause_commands(command_runtime) -> None:
    runtime = command_runtime
    runtime.runtime_asr.begin_hold = Mock()

    assert _execute(
        runtime,
        "resume-asr",
        {"audioSource": "client", "rendererId": "renderer-mobile"},
    ).ok
    assert _execute(
        runtime,
        "begin-asr-hold",
        {"audioSource": "client", "rendererId": "renderer-mobile"},
    ).ok
    assert _execute(
        runtime,
        "pause-asr",
        {"reason": "client_disconnected", "rendererId": "renderer-mobile"},
    ).ok

    runtime.runtime_asr.user_resume.assert_called_once_with(
        audio_source="external", owner_renderer_id="renderer-mobile"
    )
    runtime.runtime_asr.begin_hold.assert_called_once_with(
        audio_source="external", owner_renderer_id="renderer-mobile"
    )
    runtime.runtime_asr.user_pause.assert_called_once_with(expected_owner="renderer-mobile")
