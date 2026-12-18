from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import Mock

from application.chat.runtime import stream_wiring as wiring


def _create_wiring(**overrides):
    values = {
        "args": SimpleNamespace(history="history.json"),
        "config": SimpleNamespace(),
        "startup": SimpleNamespace(llm_manager=SimpleNamespace(), tts_manager=None),
        "transport": SimpleNamespace(emit=Mock(), bind_command_dispatcher=Mock()),
        "runtime": SimpleNamespace(
            input_queue=object(), presentation_queue=object(), ui_worker=None
        ),
        "ui_updates": SimpleNamespace(
            post_notification=Mock(),
            post_llm_reply_finished=Mock(),
        ),
        "chat_turn_service": SimpleNamespace(submit=Mock()),
        "shutdown_session": Mock(),
        "translate": lambda key, **_kwargs: key,
        "create_asr_adapter": Mock(),
        "save_history": Mock(return_value=True),
    }
    values.update(overrides)
    return wiring._StreamingSessionWiring(**values)


def test_wiring_composes_plugins_asr_and_command_dispatcher(
    monkeypatch,
) -> None:
    emit_user_text = Mock(return_value=True)
    runtime_asr = SimpleNamespace(feed_audio=Mock())
    dispatcher = SimpleNamespace(add_history_mutated_listener=Mock())
    instance = _create_wiring(
        transport=SimpleNamespace(
            emit=Mock(),
            bind_command_dispatcher=Mock(),
            bind_audio_chunk_handler=Mock(),
        )
    )
    bind_asr = Mock()
    monkeypatch.setattr(
        "plugin_system.host.wire_user_input_plugins",
        lambda queue, *, sink: (
            emit_user_text
            if queue is instance.runtime.input_queue
            and sink == instance._accept_plugin_input
            else None
        ),
    )
    monkeypatch.setattr(
        instance,
        "_create_streaming_asr",
        lambda: runtime_asr,
    )
    monkeypatch.setattr(instance, "_bind_asr_presentation_hooks", bind_asr)
    monkeypatch.setattr(
        instance,
        "_create_command_dispatcher",
        lambda: dispatcher,
    )

    bindings = instance.wire()

    assert bindings.runtime_asr is runtime_asr
    assert bindings.last_user_message == {"attachments": [], "text": ""}
    assert instance.emit_user_text is emit_user_text
    bind_asr.assert_called_once_with()
    dispatcher.add_history_mutated_listener.assert_called_once_with(instance._on_history_mutated)
    instance.transport.bind_command_dispatcher.assert_called_once_with(dispatcher)
    instance.transport.bind_audio_chunk_handler.assert_called_once_with(runtime_asr.feed_audio)


def test_plugins_learn_whether_a_hidden_prompt_may_run() -> None:
    service = SimpleNamespace(submit=Mock(), schedule_turn=Mock(return_value=False))
    instance = _create_wiring(chat_turn_service=service)

    assert instance._accept_plugin_input("nudge", attachments=[], source="plugin_prompt") is False
    service.schedule_turn.assert_called_once_with("nudge", attachments=[], source="plugin_prompt")
    instance._accept_plugin_input("typed", attachments=[])
    service.submit.assert_called_once_with("typed", attachments=[])


def test_submit_runtime_text_resolves_attachments_and_tracks_last_message(
    monkeypatch,
) -> None:
    attachment = SimpleNamespace(to_payload=lambda: {"path": "image.png"})
    emit_user_text = Mock(return_value=True)
    ui_updates = SimpleNamespace(post_notification=Mock())
    instance = _create_wiring(ui_updates=ui_updates)
    instance.emit_user_text = emit_user_text
    monkeypatch.setattr(
        wiring,
        "resolve_chat_attachments",
        lambda raw: [attachment] if raw else [],
    )

    accepted = instance.submit_runtime_text(
        " hello ",
        attachments=[{"path": "image.png"}],
    )

    assert accepted is True
    assert instance.last_user_message == {
        "attachments": [{"path": "image.png"}],
        "text": "hello",
    }
    emit_user_text.assert_called_once_with(
        "hello",
        attachments=[{"path": "image.png"}],
    )
    ui_updates.post_notification.assert_called_once_with("main.notify_submitted")


def test_submit_runtime_text_reports_unavailable_input_sink() -> None:
    ui_updates = SimpleNamespace(post_notification=Mock())
    instance = _create_wiring(ui_updates=ui_updates)
    instance.emit_user_text = None

    accepted = instance.submit_runtime_text("hello")

    assert accepted is False
    ui_updates.post_notification.assert_called_once_with("main.notify_chat")
