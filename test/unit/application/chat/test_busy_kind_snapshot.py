from application.chat.presentation.updates import StreamingUIUpdateManager
from application.runtime.event_sink import fold_event_into_snapshot, make_empty_chat_snapshot


def _fold(snapshot, event):
    return fold_event_into_snapshot(snapshot, {"seq": 1, "ts": 1, "v": 1, **event})


def test_busy_show_keeps_normalized_kind_and_hide_clears_it() -> None:
    shown = _fold(make_empty_chat_snapshot(), {"type": "busy.show", "text": "Synth", "kind": "voice"})
    assert shown["busyKind"] == "voice"

    hidden = _fold(shown, {"type": "busy.hide"})
    assert hidden["busyText"] == ""
    assert hidden["busyKind"] == ""


def test_busy_show_without_kind_defaults_to_reply() -> None:
    shown = _fold(make_empty_chat_snapshot(), {"type": "busy.show", "text": "Thinking"})
    assert shown["busyKind"] == "reply"


def test_session_closed_clears_busy_kind() -> None:
    snapshot = make_empty_chat_snapshot()
    snapshot["busyText"] = "Synth"
    snapshot["busyKind"] = "voice"
    closed = _fold(snapshot, {"type": "session.closed", "reason": "closed"})
    assert closed["busyKind"] == ""


def test_post_busy_bar_emits_kind() -> None:
    events: list[dict] = []
    manager = StreamingUIUpdateManager.__new__(StreamingUIUpdateManager)
    manager._emit = events.append  # type: ignore[method-assign]
    manager.post_busy_bar("Tool", 4.0, kind="tool")
    manager.post_busy_bar("Plain")
    assert events == [
        {"type": "busy.show", "text": "Tool", "durationSeconds": 4.0, "kind": "tool"},
        {"type": "busy.show", "text": "Plain", "durationSeconds": 0.0, "kind": "reply"},
    ]
