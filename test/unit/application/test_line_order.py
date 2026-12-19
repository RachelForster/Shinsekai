"""Dialog item output is released in item order (phase 10)."""

from __future__ import annotations

from queue import Queue

import pytest

from application.runtime.line_order import LineOrder, PresentedOrder
from application.runtime.turn_output import TurnOutputQueue, detached_queue
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _presentation_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


def _item(name: str) -> LLMDialogMessage:
    return LLMDialogMessage(name="Alice", text=name, turn_id=1, dialog_id=f"d-{name}")


def _out(name: str, **fields) -> PresentationMessage:
    return PresentationMessage(name="Alice", text=name, audio_path="", dialog_id=f"d-{name}", turn_id=1, **fields)


def _texts(queue: Queue) -> list[str]:
    texts = []
    while not queue.empty():
        texts.append(queue.get_nowait().text)
    return texts


@pytest.fixture
def order() -> LineOrder:
    return LineOrder(watch=PresentedOrder())


def test_the_oldest_item_writes_through_and_a_later_one_waits_for_it(order) -> None:
    queue: Queue = Queue()
    first, second, third = (order.open(_item(name), queue) for name in ("one", "two", "three"))

    third.put(_out("three"))
    second.put(_out("two"))
    first.put(_out("one"))
    assert _texts(queue) == ["one"] and order.held_count() == 2

    order.close(first)
    assert _texts(queue) == ["two"]  # the third waits for the second, which is still open
    second.put(_out("two-b"))
    assert _texts(queue) == ["two-b"]

    order.close(second)
    order.close(third)
    assert _texts(queue) == ["three"] and order.held_count() == 0


def test_output_that_outlives_its_turn_is_never_held(order) -> None:
    queue: Queue = Queue()
    order.open(_item("one"), queue)
    second = order.open(_item("cg"), queue)

    second.put(_out("cg", session_epoch=3))

    assert _texts(queue) == ["cg"]


def test_a_dropped_item_discards_what_it_held_and_what_it_puts_later(order) -> None:
    queue: Queue = Queue()
    first = order.open(_item("one"), queue)
    second = order.open(_item("two"), queue)
    second.put(_out("two"))

    order.close(second, dropped=True)
    second.put(_out("two-late"))
    order.close(first)

    assert _texts(queue) == []


def test_the_held_output_of_a_cancelled_item_is_discarded_when_its_turn_comes(order) -> None:
    queue: Queue = Queue()
    cancelled = [False]
    first = order.open(_item("one"), queue)
    second = order.open(_item("two"), queue, cancelled=lambda: cancelled[0])
    second.put(_out("two"))

    cancelled[0] = True
    order.close(first)

    assert _texts(queue) == []


def test_a_closed_item_s_late_output_goes_straight_through_once_nothing_before_it_is_open(order) -> None:
    queue: Queue = Queue()
    first = order.open(_item("one"), queue)
    order.close(first)

    first.put(_out("one-late"))

    assert _texts(queue) == ["one-late"]


def test_detaching_a_turn_bound_writer_reaches_the_real_queue(order) -> None:
    queue: Queue = Queue()
    writer = order.open(_item("one"), queue)

    assert detached_queue(TurnOutputQueue(writer, turn_id=1, dialog_id="d-one")) is queue


def test_outputs_presented_in_item_order_are_not_reported(order) -> None:
    watch = PresentedOrder()
    for seq, name in enumerate(("one", "two"), start=1):
        watch.note(1, f"d-{name}", seq)

    flags = [watch.presented(out) for out in (_out("one", segment_index=0), _out("one", segment_index=1), _out("two"))]

    assert flags == [False, False, False]
    assert watch.presented(_out("cg", session_epoch=2)) is False  # a background picture is never checked


def test_an_earlier_item_or_segment_presented_late_is_reported() -> None:
    watch = PresentedOrder()
    for seq, name in enumerate(("one", "two"), start=1):
        watch.note(1, f"d-{name}", seq)

    assert watch.presented(_out("two", segment_index=0)) is False
    assert watch.presented(_out("one", segment_index=0)) is True
    assert watch.presented(_out("two", segment_index=2)) is False
    assert watch.presented(_out("two", segment_index=1)) is True


def test_the_presentation_worker_reports_each_output_it_presents(monkeypatch) -> None:
    watch = PresentedOrder()
    monkeypatch.setattr("application.runtime.workers.presentation_worker.presented_order", watch)
    runtime = _runtime(Clock(0.0))
    turn = runtime.chat_turn_service.begin_turn()
    for seq, name in enumerate(("one", "two"), start=1):
        watch.note(turn.id, f"d-{name}", seq)
    for name in ("two", "one"):
        runtime.presentation_queue.put(_out(name).model_copy(update={"turn_id": turn.id}))
    runtime.presentation_queue.put(None)
    reported: list = []
    monkeypatch.setattr(watch, "presented", lambda out, _check=watch.presented: reported.append(_check(out)))

    _presentation_worker(runtime, []).run()

    assert reported == [False, True]
