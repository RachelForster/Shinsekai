"""Every begun turn ends exactly once, with the outcome that ended it."""

from __future__ import annotations

import pytest

from core.messaging.chat_turn_service import ChatTurnService
from core.messaging.turn_lifecycle import RECENT_OUTCOMES, TurnLifecycle, TurnOutcome
from sdk.messages import PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


def _service(**kwargs):
    events: list[tuple[str, int, str]] = []
    service = ChatTurnService(**kwargs)
    service.add_turn_listener(
        on_begin=lambda turn: events.append(("begin", turn.id, "")),
        on_end=lambda turn, outcome: events.append(("end", turn.id, outcome.value)),
    )
    return service, events


def _complete(service, turn):
    service.mark_generation_complete(turn)
    return service.mark_idle(turn)


def test_a_turn_that_plays_out_ends_completed_once():
    service, events = _service()
    turn = service.begin_turn()

    assert _complete(service, turn) is True
    assert service.mark_idle(turn) is False
    service.interrupt()

    assert events == [("begin", 1, ""), ("end", 1, "completed")]
    assert service.turn_outcome(turn.id) is TurnOutcome.COMPLETED


@pytest.mark.parametrize("outcome", [TurnOutcome.SILENT, TurnOutcome.FAILED, TurnOutcome.REJECTED])
def test_a_noted_outcome_is_used_when_the_turn_goes_idle(outcome):
    service, events = _service()
    turn = service.begin_turn()

    service.note_outcome(turn, outcome)
    _complete(service, turn)

    assert events[-1] == ("end", 1, outcome.value)


def test_interrupt_ends_the_turn_interrupted():
    service, events = _service()
    turn = service.begin_turn()

    service.interrupt()

    assert turn.is_cancelled()
    assert events[-1] == ("end", 1, "interrupted")


def test_a_turn_the_scheduler_discards_ends_expired():
    clock = [0.0]
    service, events = _service(clock=lambda: clock[0])
    turn = service.begin_turn(source=PLUGIN_PROMPT_SOURCE, expires_at=20.0)

    clock[0] = 23.0
    assert service.admit_presentation(turn) is False

    assert turn.is_discarded()
    assert events[-1] == ("end", 1, "expired")


def test_a_newer_turn_supersedes_one_still_presenting():
    service, events = _service()
    old = service.begin_turn()
    service.mark_generation_complete(old)

    new = service.begin_turn()
    assert service.mark_idle(old) is False  # its leftover voice finished after the new turn began

    assert events == [("begin", 1, ""), ("end", 1, "superseded"), ("begin", 2, "")]
    assert not old.is_cancelled()
    assert new.id == 2


def test_close_ends_the_open_turn_and_moves_the_epoch_on():
    service, events = _service()
    service.begin_turn()
    epoch = service.epoch.current()

    service.close()
    service.close()

    assert events[-1] == ("end", 1, "closed")
    assert [event for event in events if event[0] == "end"] == [("end", 1, "closed")]
    assert service.epoch.current() > epoch


def test_revert_or_clear_moves_the_epoch_on_without_ending_a_turn():
    service, events = _service()
    service.begin_turn()
    epoch = service.epoch.current()

    assert service.invalidate_output() == epoch + 1
    assert events == [("begin", 1, "")]


def test_a_listener_may_call_back_into_the_service():
    service = ChatTurnService()
    seen: list[bool] = []
    service.add_turn_listener(on_end=lambda _turn, _outcome: seen.append(service.is_active()))
    turn = service.begin_turn()

    _complete(service, turn)

    assert seen == [False]


def test_a_failing_listener_does_not_stop_the_others():
    service = ChatTurnService()
    heard: list[str] = []

    def broken(_turn, _outcome):
        raise RuntimeError("listener bug")

    service.add_turn_listener(on_end=broken)
    remove = service.add_turn_listener(on_end=lambda _turn, outcome: heard.append(outcome.value))
    _complete(service, service.begin_turn())
    remove()
    _complete(service, service.begin_turn())

    assert heard == ["completed"]


def test_the_lifecycle_forgets_old_outcomes():
    lifecycle = TurnLifecycle()
    service = ChatTurnService()
    for _ in range(RECENT_OUTCOMES + 1):
        turn = service.begin_turn()
        lifecycle.publish(lifecycle.begin(turn))
    lifecycle.publish(lifecycle.end_open(TurnOutcome.COMPLETED))

    assert lifecycle.outcome_of(1) is None
    assert lifecycle.outcome_of(2) is TurnOutcome.SUPERSEDED
    assert lifecycle.outcome_of(RECENT_OUTCOMES + 1) is TurnOutcome.COMPLETED
