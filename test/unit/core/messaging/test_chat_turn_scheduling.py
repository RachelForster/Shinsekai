"""ChatTurnService scheduling of host-initiated turns: waiting, priority and dedupe."""

from __future__ import annotations

import pytest

from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


def test_host_turn_is_delivered_at_once_when_the_pipeline_is_idle(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.clock.now = 5.0

    assert pipeline.service.schedule_turn("look", source=PERCEPTION_SOURCE) is True

    assert pipeline.delivered == [
        ("look", {"attachments": [], "source": PERCEPTION_SOURCE, "expires_at": 25.0, "ticket_id": 1})
    ]


def test_task_report_waits_for_the_active_turn_without_interrupting_it(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    user_turn = pipeline.pick_up()

    pipeline.service.submit("done", source=AGENT_REPORT_SOURCE)

    assert pipeline.texts() == ["hello"]
    assert pipeline.events == [] and not user_turn.is_cancelled()
    pipeline.finish(user_turn)
    assert pipeline.delivered[-1] == ("done", {"attachments": [], "source": AGENT_REPORT_SOURCE, "ticket_id": 1})


def test_user_input_still_interrupts_and_goes_before_waiting_host_turns(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("first")
    first = pipeline.pick_up()
    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)

    pipeline.service.submit("second")

    assert first.is_cancelled()
    assert pipeline.events == ["cancel", "clear", "stop"]
    assert pipeline.interrupted == [first.id]
    assert pipeline.texts() == ["first", "second"]
    pipeline.finish(pipeline.pick_up())
    assert pipeline.texts() == ["first", "second", "report"]


def test_waiting_turns_run_by_priority_one_per_idle_pipeline(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("chat", source=PLUGIN_PROMPT_SOURCE)
    pipeline.service.submit("screen", source=PERCEPTION_SOURCE)
    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)
    pipeline.service.submit("question", source=AGENT_QUESTION_SOURCE)

    order = []
    for _ in range(4):
        pipeline.finish(turn)
        order.append(pipeline.texts()[-1])
        turn = pipeline.pick_up()

    assert order == ["question", "report", "screen", "chat"]


def test_same_dedupe_key_delivers_only_the_latest_waiting_turn(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("old", source=AGENT_REPORT_SOURCE, dedupe_key="attempt-7")
    pipeline.service.submit("other", source=AGENT_REPORT_SOURCE, dedupe_key="attempt-8")
    pipeline.service.submit("new", source=AGENT_REPORT_SOURCE, dedupe_key="attempt-7")

    pipeline.finish(turn)
    pipeline.finish(pipeline.pick_up())
    pipeline.finish(pipeline.pick_up())

    assert pipeline.texts() == ["hello", "other", "new"]


def test_ttl_override_and_expiry_while_waiting(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("short", source=PLUGIN_PROMPT_SOURCE, ttl_sec=5)
    pipeline.service.submit("screen", source=PERCEPTION_SOURCE)

    pipeline.clock.now = 10.0
    pipeline.finish(turn)

    assert pipeline.delivered[-1] == (
        "screen",
        {"attachments": [], "source": PERCEPTION_SOURCE, "expires_at": 20.0, "ticket_id": 1},
    )


def test_pending_downstream_work_or_queued_input_holds_host_turns_until_poll(make_pipeline) -> None:
    busy = {"downstream": True, "input": False}
    pipeline = make_pipeline(
        has_pending_work=lambda: busy["downstream"],
        has_queued_input=lambda: busy["input"],
    )

    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)
    busy.update(downstream=False, input=True)
    pipeline.service.poll()
    assert pipeline.delivered == []

    busy["input"] = False
    pipeline.service.poll()
    assert pipeline.texts() == ["report"]


def test_turn_dropped_at_dequeue_lets_the_next_one_through_on_poll(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("screen", source=PERCEPTION_SOURCE)
    pipeline.service.submit("chat", source=PLUGIN_PROMPT_SOURCE)
    pipeline.finish(turn)
    assert pipeline.texts()[-1] == "screen"

    pipeline.clock.now = 25.0  # the screen turn went stale in the input queue
    assert pipeline.pick_up() is None
    pipeline.service.poll()

    assert pipeline.delivered[-1] == (
        "chat",
        {"attachments": [], "source": PLUGIN_PROMPT_SOURCE, "expires_at": 60.0, "ticket_id": 2},
    )


def test_batch_cancel_and_close_drop_waiting_host_turns(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)

    pipeline.service.cancel_pending_batch()
    pipeline.finish(turn)

    assert pipeline.texts() == ["hello"]
    pipeline.service.close()
    assert pipeline.service.schedule_turn("late", source=AGENT_REPORT_SOURCE) is False
    assert pipeline.texts() == ["hello"]


def test_schedule_turn_with_user_source_is_ordinary_user_input(make_pipeline) -> None:
    pipeline = make_pipeline()

    assert pipeline.service.schedule_turn("hi", source=" user ") is True
    assert pipeline.service.schedule_turn("", source=AGENT_REPORT_SOURCE) is False

    assert pipeline.delivered == [("hi", {})]
