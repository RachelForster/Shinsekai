"""Task turns carry their dedupe key and ask the host's first-output gate once."""

from __future__ import annotations

import pytest

from core.chat_history.models import PERCEPTION_SOURCE
from core.messaging.turn_lifecycle import TurnOutcome
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE

pytestmark = pytest.mark.unit


class Gate:
    def __init__(self, *answers: bool) -> None:
        self.answers = list(answers)
        self.calls: list[tuple[int, bool, bool]] = []

    def __call__(self, turn, *, quiet: bool, claim: bool) -> bool:
        self.calls.append((turn.id, quiet, claim))
        return self.answers.pop(0) if self.answers else True


def test_a_keyed_task_turn_hands_its_key_to_the_input_queue(make_pipeline) -> None:
    pipeline = make_pipeline()

    pipeline.service.schedule_turn("done", source=AGENT_REPORT_SOURCE, dedupe_key="ad_1#1")

    assert pipeline.delivered == [
        ("done", {"attachments": [], "source": AGENT_REPORT_SOURCE, "ticket_id": 1, "turn_key": "ad_1#1"})
    ]


def test_the_gate_is_asked_once_and_a_claimed_turn_plays_on(make_pipeline) -> None:
    gate = Gate(True)
    pipeline = make_pipeline(first_output_gate=gate)
    pipeline.service.schedule_turn("done", source=AGENT_REPORT_SOURCE, dedupe_key="ad_1#1")
    turn = pipeline.pick_up()

    assert pipeline.service.admit_presentation(turn, reply_line=False)  # a stage direction first
    assert pipeline.service.admit_presentation(turn)
    assert pipeline.service.admit_presentation(turn)

    assert gate.calls == [(turn.id, False, False), (turn.id, False, True)]
    assert turn.presented.is_set() and not turn.is_cancelled()


def test_a_refused_task_turn_is_discarded_before_its_first_line(make_pipeline) -> None:
    gate = Gate(False)
    pipeline = make_pipeline(first_output_gate=gate)
    ended: list[TurnOutcome] = []
    pipeline.service.add_turn_listener(on_end=lambda _turn, outcome: ended.append(outcome))
    pipeline.service.schedule_turn("which file?", source=AGENT_QUESTION_SOURCE, dedupe_key="ad_2#1")
    turn = pipeline.pick_up()

    assert not pipeline.service.admit_presentation(turn)

    assert turn.is_cancelled() and turn.discarded.is_set()
    assert ended == [TurnOutcome.EXPIRED]


def test_the_gate_hears_do_not_disturb_and_skips_user_turns_and_chatter(make_pipeline) -> None:
    gate = Gate()
    pipeline = make_pipeline(first_output_gate=gate)
    pipeline.service.submit("hello")
    user_turn = pipeline.pick_up()
    assert pipeline.service.admit_presentation(user_turn)
    pipeline.finish(user_turn)
    pipeline.service.schedule_turn("look", source=PERCEPTION_SOURCE)
    chatter = pipeline.pick_up()
    assert pipeline.service.admit_presentation(chatter)
    pipeline.finish(chatter)
    assert gate.calls == []

    pipeline.service.schedule_turn("done", source=AGENT_REPORT_SOURCE)
    report = pipeline.pick_up()
    pipeline.service.set_quiet_for(60)
    pipeline.service.admit_presentation(report)

    assert gate.calls == [(report.id, True, True)]


def test_a_failing_gate_lets_the_turn_play(make_pipeline) -> None:
    def broken(_turn, *, quiet, claim):
        raise RuntimeError("store closed")

    pipeline = make_pipeline(first_output_gate=broken)
    pipeline.service.schedule_turn("done", source=AGENT_REPORT_SOURCE)
    turn = pipeline.pick_up()

    assert pipeline.service.admit_presentation(turn)
    assert turn.presented.is_set()
