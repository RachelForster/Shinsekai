from unittest.mock import Mock

from application.chat.presentation.updates import StreamingUIUpdateManager
from application.media.resource_urls import UnconfiguredResourceUrls


def test_saved_voice_notice_expires_without_clearing_newer_notice(monkeypatch) -> None:
    callbacks = []

    class FakeTimer:
        def __init__(self, _delay, callback):
            callbacks.append(callback)
            self.daemon = False

        def start(self) -> None:
            pass

    monkeypatch.setattr("application.chat.presentation.updates.threading.Timer", FakeTimer)
    sink = Mock()
    ui = StreamingUIUpdateManager(sink, chat_history=[], resource_urls=UnconfiguredResourceUrls())

    ui.post_notification("语音已保存")
    ui.post_notification("另一条通知")
    callbacks[0]()
    assert sink.emit.call_count == 2

    ui.post_notification("语音已保存")
    callbacks[1]()
    assert sink.emit.call_args.args[0] == {"type": "notification.change", "text": ""}


def test_structured_notification_clears_after_delay_and_folds_into_snapshot(monkeypatch) -> None:
    from application.chat.stage_events import fold_event_into_snapshot, make_empty_chat_snapshot

    scheduled: list[tuple[float, object]] = []

    class FakeTimer:
        def __init__(self, delay, callback):
            scheduled.append((delay, callback))
            self.daemon = False

        def start(self) -> None:
            pass

    monkeypatch.setattr("application.chat.presentation.updates.threading.Timer", FakeTimer)
    sink = Mock()
    ui = StreamingUIUpdateManager(sink, chat_history=[], resource_urls=UnconfiguredResourceUrls())

    ui.post_notification("", clear_after=4.0, message_key="chat.stage.ttsFailed", message_params={"name": "Alice"})
    emitted = sink.emit.call_args.args[0]
    assert emitted == {
        "type": "notification.change",
        "text": "",
        "messageKey": "chat.stage.ttsFailed",
        "messageParams": {"name": "Alice"},
    }
    assert scheduled[0][0] == 4.0

    snapshot = fold_event_into_snapshot(make_empty_chat_snapshot(), {**emitted, "seq": 1, "ts": 0, "v": 1})
    assert snapshot["notificationMessageKey"] == "chat.stage.ttsFailed"
    assert snapshot["notificationMessageParams"] == {"name": "Alice"}

    scheduled[0][1]()
    cleared = sink.emit.call_args.args[0]
    assert cleared == {"type": "notification.change", "text": ""}
    cleared_snapshot = fold_event_into_snapshot(snapshot, {**cleared, "seq": 2, "ts": 1, "v": 1})
    assert "notificationMessageKey" not in cleared_snapshot
    assert "notificationMessageParams" not in cleared_snapshot
