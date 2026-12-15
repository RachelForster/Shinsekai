"""Presentation output is bound to the turn and segment that produced it (R02)."""

from __future__ import annotations

import threading
from types import SimpleNamespace

import pytest

from application.runtime.turn_output import TurnOutputQueue, detached_queue
from application.runtime.workers import DialogMediaWorker
from application.runtime.context import get_app_runtime
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _line,
    _presentation_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


def _present(runtime, *messages) -> list:
    for message in messages:
        runtime.presentation_queue.put(message)
    runtime.presentation_queue.put(None)
    dispatched: list = []
    _presentation_worker(runtime, dispatched).run()
    return dispatched


def _scene() -> PresentationMessage:
    return PresentationMessage(audio_path="", name="SCENE", text="", asset_id="2", is_system_message=True)


def _notice() -> PresentationMessage:
    return PresentationMessage(
        audio_path="", name="system", text="the model failed", asset_id="-1", is_system_message=True
    )


def test_the_media_stage_stamps_turn_and_segment_on_each_output():
    runtime = _runtime(Clock(0.0))
    turn = runtime.chat_turn_service.begin_turn()
    worker = DialogMediaWorker(runtime.dialog_queue, runtime.presentation_queue)

    def dispatch(item):
        queue = get_app_runtime().presentation_queue
        for text in ("Hi", "there"):
            queue.put(_line(text).model_copy(update={"dialog_id": item.dialog_id}))
        queue.put(_notice())

    worker.dialog_media_dispatcher = SimpleNamespace(dispatch=dispatch)
    worker._dispatch_with_cancel(
        LLMDialogMessage(name="Alice", text="Hi there", asset_id="0", turn_id=turn.id, dialog_id="d-1"), turn
    )

    shown = [runtime.presentation_queue.get_nowait() for _ in range(3)]
    assert [(item.text, item.turn_id, item.segment_index) for item in shown] == [
        ("Hi", turn.id, 0),
        ("there", turn.id, 1),
        ("the model failed", turn.id, None),
    ]
    assert "segment_index" not in shown[0].model_dump() and "turn_id" not in shown[0].model_dump()


def test_a_stage_direction_does_not_stand_in_for_the_first_reply_line():
    """A screen comment's scene change at 5 s, its first line at 25 s after the comment expired."""
    clock = Clock(0.0)
    runtime = _runtime(clock)
    turn = runtime.chat_turn_service.begin_turn(source=PERCEPTION_SOURCE, expires_at=20.0)

    clock.now = 5.0
    assert [item.name for item in _present(runtime, _scene(), _notice())] == ["SCENE", "system"]
    assert not turn.presented.is_set()
    clock.now = 25.0
    assert _present(runtime, _line("first").model_copy(update={"turn_id": turn.id})) == []

    assert turn.is_discarded()


def test_an_older_turns_leftover_line_plays_without_presenting_the_new_turn():
    clock = Clock(0.0)
    runtime = _runtime(clock)
    service = runtime.chat_turn_service
    old = service.begin_turn()
    service.mark_generation_complete(old)
    new = service.begin_turn(source=PERCEPTION_SOURCE, expires_at=20.0)  # the old turn is superseded

    shown = _present(runtime, _line("old reply").model_copy(update={"turn_id": old.id}))
    assert [item.text for item in shown] == ["old reply"]
    assert not new.presented.is_set()
    clock.now = 25.0
    assert _present(runtime, _line("comment").model_copy(update={"turn_id": new.id})) == []
    assert new.is_discarded()


def test_an_interrupted_turns_late_output_is_dropped():
    runtime = _runtime(Clock(0.0))
    service = runtime.chat_turn_service
    old = service.begin_turn()
    service.interrupt()
    service.begin_turn()

    assert _present(runtime, _line("late").model_copy(update={"turn_id": old.id})) == []


def test_the_turn_output_queue_drops_after_cancellation_and_unwraps():
    raw = []
    cancelled = threading.Event()
    queue = TurnOutputQueue(SimpleNamespace(put=lambda item, *a, **k: raw.append(item)), cancelled, turn_id=3)

    queue.put("not a presentation message")
    cancelled.set()
    queue.put(_line("late"))

    assert raw == ["not a presentation message"]
    assert detached_queue(TurnOutputQueue(queue)) is queue.detached
