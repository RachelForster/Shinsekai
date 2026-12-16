"""Do-not-disturb and the three checkpoints for optional host-initiated chatter."""

from __future__ import annotations

import pytest

from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


def test_checkpoint_one_drops_chatter_submitted_under_quiet_even_when_idle(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.set_quiet_for(600)

    assert pipeline.service.schedule_turn("screen", source=PERCEPTION_SOURCE) is False
    assert pipeline.service.schedule_turn("chat", source=PLUGIN_PROMPT_SOURCE) is False
    assert pipeline.service.schedule_turn("report", source=AGENT_REPORT_SOURCE) is True
    pipeline.finish(pipeline.pick_up())
    assert pipeline.service.schedule_turn("question", source=AGENT_QUESTION_SOURCE) is True

    assert pipeline.texts() == ["report", "question"]


def test_quiet_drops_waiting_chatter_for_good_and_keeps_task_turns(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()
    pipeline.service.submit("screen", source=PERCEPTION_SOURCE)
    pipeline.service.submit("chat", source=PLUGIN_PROMPT_SOURCE)
    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)

    pipeline.service.set_quiet_for(30)
    pipeline.finish(turn)
    pipeline.finish(pipeline.pick_up())
    pipeline.clock.now = 31.0
    pipeline.service.set_quiet_for(0)
    pipeline.service.poll()

    assert pipeline.texts() == ["hello", "report"]
    assert pipeline.service.quiet_remaining() == 0.0


def test_quiet_does_not_touch_the_user_turn_or_its_input(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.submit("hello")
    turn = pipeline.pick_up()

    pipeline.service.set_quiet_for(600)
    pipeline.service.submit("again")

    assert pipeline.events == ["cancel", "clear", "stop"]  # the user's own interrupt only
    assert turn.is_cancelled() and not turn.is_discarded()
    assert pipeline.service.admit_dequeued() is True
    assert pipeline.service.admit_presentation(pipeline.service.begin_turn()) is True


def test_checkpoint_two_drops_chatter_that_met_quiet_in_the_input_queue(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("chat", source=PLUGIN_PROMPT_SOURCE)

    pipeline.service.set_quiet_for(60)

    assert pipeline.pick_up() is None


def test_checkpoint_three_discards_a_turn_that_expired_while_it_was_prepared(make_pipeline) -> None:
    """Passes the dequeue check at 19 s, its first line is ready at 23 s: never shown."""
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("screen", source=PERCEPTION_SOURCE)

    pipeline.clock.now = 19.0
    turn = pipeline.pick_up()
    assert turn is not None
    pipeline.clock.now = 23.0

    assert pipeline.service.admit_presentation(turn) is False
    assert turn.is_cancelled() and turn.is_discarded()
    assert pipeline.events == ["cancel", "clear", "stop"]
    assert pipeline.interrupted == []  # not a user interrupt
    assert pipeline.service.is_active() is False


def test_checkpoint_three_lets_a_fresh_turn_play_to_the_end(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("screen", source=PERCEPTION_SOURCE)
    pipeline.clock.now = 10.0
    turn = pipeline.pick_up()

    assert pipeline.service.admit_presentation(turn) is True
    pipeline.clock.now = 25.0  # its later lines are past the deadline, but it already started
    pipeline.service.set_quiet_for(600)

    assert pipeline.service.admit_presentation(turn) is True
    assert not turn.is_cancelled()
    assert pipeline.events == []


def test_quiet_during_synthesis_stops_a_chatter_turn_that_has_not_shown_anything(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("chat", source=PLUGIN_PROMPT_SOURCE)
    turn = pipeline.pick_up()
    pipeline.service.submit("report", source=AGENT_REPORT_SOURCE)

    pipeline.service.set_quiet_for(600)

    assert turn.is_cancelled() and turn.is_discarded()
    assert pipeline.events == ["cancel", "clear", "stop"]
    assert pipeline.interrupted == []
    assert pipeline.service.admit_presentation(turn) is False
    assert pipeline.texts() == ["chat", "report"]  # the task report still runs next


def test_quiet_does_not_stop_a_task_report_in_progress(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("report", source=AGENT_REPORT_SOURCE)
    turn = pipeline.pick_up()

    pipeline.service.set_quiet_for(600)

    assert not turn.is_cancelled()
    assert pipeline.service.admit_presentation(turn) is True


def test_presentation_check_ignores_a_turn_that_is_no_longer_current(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.service.schedule_turn("chat", source=PLUGIN_PROMPT_SOURCE)
    stale = pipeline.pick_up()
    pipeline.service.submit("hello")
    current = pipeline.pick_up()

    assert pipeline.service.admit_presentation(stale) is False
    assert not current.is_cancelled()


def test_quiet_window_runs_on_the_service_clock(make_pipeline) -> None:
    pipeline = make_pipeline()
    pipeline.clock.now = 100.0

    pipeline.service.set_quiet_for(90)
    pipeline.clock.now = 130.0
    assert pipeline.service.quiet_remaining() == 60.0
    pipeline.clock.now = 190.0
    assert pipeline.service.quiet_remaining() == 0.0
    assert pipeline.service.schedule_turn("chat", source=PLUGIN_PROMPT_SOURCE) is True

    pipeline.service.set_quiet(50.0)  # a deadline in the past ends do-not-disturb
    assert pipeline.service.quiet_remaining() == 0.0
