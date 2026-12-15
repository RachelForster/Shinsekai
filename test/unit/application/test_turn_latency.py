"""Latency marks of the chat pipeline: what each structured record says and when it is written."""

from __future__ import annotations

import logging
from types import SimpleNamespace

import pytest

from application.runtime import turn_latency
from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INPUT_KIND_VOICE,
    INTERRUPT_EVENT,
    LATENCY_SCHEMA,
    PLAYBACK_STOP_EVENT,
    STAGE_CUES_CALL_EVENT,
    STOP_ACK_EVENT,
    TurnLatencyProbe,
    log_timed_call,
    milliseconds,
)
from application.runtime.turn_latency_scope import TimingIdentity, timing_scope
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


class _Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def clock() -> _Clock:
    return _Clock()


@pytest.fixture
def probe(clock: _Clock, caplog: pytest.LogCaptureFixture) -> TurnLatencyProbe:
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    return TurnLatencyProbe(clock=clock)


def _records(caplog: pytest.LogCaptureFixture, event: str) -> list[logging.LogRecord]:
    return [record for record in caplog.records if getattr(record, "event", "") == event]


def _play(probe: TurnLatencyProbe, playback_id: str, turn_id: int | None, *, dialog_id: str = "d", segment: int = 0) -> None:
    """Request a voice for the segment ``turn_id``/``dialog_id``/``segment`` (no receipt yet)."""
    with timing_scope(TimingIdentity(turn_id=turn_id, dialog_id=dialog_id, segment_index=segment)):
        probe.playback_requested(playback_id)


def _voice(probe: TurnLatencyProbe, playback_id: str, turn_id: int | None, **kwargs) -> None:
    _play(probe, playback_id, turn_id, **kwargs)
    probe.playback_receipt(playback_id, "started", True)


def _run_user_turn(probe: TurnLatencyProbe, clock: _Clock, turn_id: int, *, kind: str = "text") -> None:
    probe.mark_user_input(kind)
    clock.advance(0.2)
    probe.begin_turn(turn_id, source="user")
    clock.advance(0.3)
    probe.mark_submitted(turn_id)
    clock.advance(1.0)
    probe.mark_dialog_item(turn_id, SimpleNamespace(name="Alice"))
    clock.advance(0.4)
    _play(probe, f"p{turn_id}", turn_id)
    clock.advance(0.1)
    probe.playback_receipt(f"p{turn_id}", "started", True)


def test_first_voice_record_splits_the_wait_into_its_stages(probe, clock, caplog) -> None:
    _run_user_turn(probe, clock, 7, kind=INPUT_KIND_VOICE)

    [record] = _records(caplog, FIRST_VOICE_EVENT)
    assert (record.input_basis, record.asr_final_to_voice_ms) == ("asr_final", 2000.0)
    assert not hasattr(record, "text_sent_to_voice_ms")
    assert record.submit_to_voice_ms == 1500.0
    assert record.submit_to_first_line_ms == 1000.0
    assert record.first_line_to_voice_ms == 500.0
    assert record.play_request_to_voice_ms == 100.0
    assert (record.source, record.input_kind, record.overlapped) == ("user", "voice", False)
    assert (record.turn_id, record.dialog_id, record.segment_index, record.playback_id) == (7, "d", 0, "p7")
    assert (record.turn_seq, record.cold_start, record.schema) == (1, True, LATENCY_SCHEMA)


def test_only_the_first_turn_is_cold_and_each_turn_logs_its_first_voice_once(probe, clock, caplog) -> None:
    _run_user_turn(probe, clock, 1)
    _voice(probe, "p1-second", 1, segment=1)  # the second clip of the same turn
    _run_user_turn(probe, clock, 2)

    records = _records(caplog, FIRST_VOICE_EVENT)
    assert [(record.turn_id, record.turn_seq, record.cold_start) for record in records] == [(1, 1, True), (2, 2, False)]


def test_a_voice_is_the_first_voice_of_its_own_turn_whatever_turn_began_last(probe, clock, caplog) -> None:
    probe.begin_turn(2, source="user")
    probe.mark_submitted(2)
    probe.begin_turn(3, source="user", overlapped=True)
    clock.advance(0.3)
    _voice(probe, "old", 2)  # the leftover clip of turn 2 plays after turn 3 began
    assert [record.turn_id for record in _records(caplog, FIRST_VOICE_EVENT)] == [2]

    probe.mark_submitted(3)
    clock.advance(0.4)
    _voice(probe, "new", 3)

    old, new = _records(caplog, FIRST_VOICE_EVENT)
    assert (old.playback_id, old.submit_to_voice_ms, old.overlapped) == ("old", 300.0, False)
    assert (new.playback_id, new.submit_to_voice_ms, new.overlapped) == ("new", 400.0, True)
    assert new.input_basis == "" and new.submit_to_first_line_ms is None


def test_voices_of_unknown_or_unsubmitted_turns_and_late_starts_are_not_first_voices(probe, clock, caplog) -> None:
    probe.begin_turn(4, source="user")

    _voice(probe, "before-submit", 4)
    _voice(probe, "unbound", None)
    _voice(probe, "unknown", 99)
    probe.mark_submitted(4)
    _play(probe, "stopped", 4)
    probe.playback_stop_requested("stopped")
    probe.playback_receipt("stopped", "started", True)  # started only after its stop: not heard
    probe.playback_receipt("never-requested", "started", True)
    _play(probe, "late", 4)
    probe.playback_receipt("late", "started", False)  # for an attempt the controller already ended

    assert _records(caplog, FIRST_VOICE_EVENT) == []


@pytest.mark.parametrize("source", [PLUGIN_PROMPT_SOURCE, PERCEPTION_SOURCE])
def test_internal_turns_leave_the_pending_user_input_to_the_user_turn(probe, clock, caplog, source) -> None:
    probe.mark_user_input()
    probe.begin_turn(1, source=source)
    probe.mark_submitted(1)
    _voice(probe, "a", 1)
    clock.advance(2.0)
    probe.begin_turn(2, source="user")
    probe.mark_submitted(2)
    _voice(probe, "b", 2)

    internal, user = _records(caplog, FIRST_VOICE_EVENT)
    assert (internal.source, internal.input_basis) == (source, "")
    assert (user.source, user.input_basis, user.text_sent_to_voice_ms) == ("user", "text_sent", 2000.0)


def test_a_stale_user_input_mark_is_not_used(probe, clock, caplog) -> None:
    probe.mark_user_input()
    clock.advance(turn_latency.USER_INPUT_MAX_AGE_SECONDS + 1)
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1)
    _voice(probe, "a", 1)

    [record] = _records(caplog, FIRST_VOICE_EVENT)
    assert (record.input_basis, record.input_kind, record.pending_inputs) == ("", "", 0)


def test_an_interrupt_names_the_voice_it_stopped_and_its_receipt_confirms_that_stop(probe, clock, caplog) -> None:
    _run_user_turn(probe, clock, 5)
    clock.advance(1.0)
    probe.playback_stop_requested("p5")  # during the dispatch, which took 50 ms in all
    clock.advance(0.02)
    probe.interrupted(5, 0.05)
    clock.advance(0.2)
    probe.playback_receipt("p5", "interrupted", False)
    probe.playback_receipt("p5", "interrupted", False)  # a repeated receipt confirms nothing more

    [interrupt] = _records(caplog, INTERRUPT_EVENT)
    assert (interrupt.stop_dispatch_ms, interrupt.phase, interrupt.playback_id) == (50.0, "speaking", "p5")
    assert (interrupt.start_to_stop_ms, interrupt.turn_id, interrupt.turn_seq) == (30.0, 5, 1)
    [stop] = _records(caplog, PLAYBACK_STOP_EVENT)
    assert (stop.playback_id, stop.turn_id, stop.voice_started) == ("p5", 5, True)
    [ack] = _records(caplog, STOP_ACK_EVENT)
    assert (ack.playback_id, ack.state, ack.stop_to_ack_ms) == ("p5", "interrupted", 220.0)


def test_interrupt_phase_without_a_voice_and_receipts_that_confirm_nothing(probe, clock, caplog) -> None:
    probe.begin_turn(1, source="user")
    probe.interrupted(1, 0.0)
    probe.interrupted(2, 0.0)
    _play(probe, "a", 1)
    probe.playback_receipt("a", "interrupted", True)  # stopped by the renderer itself: no stop to confirm
    _play(probe, "b", 1)
    probe.playback_stop_requested("b")
    probe.playback_receipt("b", "started", False)  # not a terminal state
    clock.advance(turn_latency.STOP_ACK_WINDOW_SECONDS + 1)
    probe.playback_receipt("b", "interrupted", False)  # too late to say when the voice stopped

    assert [(record.phase, record.playback_id) for record in _records(caplog, INTERRUPT_EVENT)] == [
        ("generating", ""), ("idle", ""),
    ]
    assert [record.playback_id for record in _records(caplog, PLAYBACK_STOP_EVENT)] == ["b"]
    assert _records(caplog, STOP_ACK_EVENT) == []


def test_each_stop_is_paired_with_its_own_attempt_across_consecutive_interrupts(probe, clock, caplog) -> None:
    _run_user_turn(probe, clock, 1)
    probe.playback_stop_requested("p1")
    probe.interrupted(1, 0.0)
    clock.advance(1.0)
    _run_user_turn(probe, clock, 2)
    probe.playback_stop_requested("p2")
    probe.interrupted(2, 0.0)
    clock.advance(0.5)
    probe.playback_receipt("p1", "interrupted", False)  # the first voice's receipt arrives last but one
    clock.advance(0.3)
    probe.playback_receipt("p2", "finished", False)

    acks = {record.playback_id: record.stop_to_ack_ms for record in _records(caplog, STOP_ACK_EVENT)}
    assert acks == {"p1": 3500.0, "p2": 800.0}
    assert [record.playback_id for record in _records(caplog, INTERRUPT_EVENT)] == ["p1", "p2"]


def test_tags_name_the_turn_they_belong_to_not_the_turn_in_progress(probe) -> None:
    probe.begin_turn(1, source="user")
    probe.begin_turn(2, source="user")

    first = probe.tags_for(TimingIdentity(turn_id=1, dialog_id="d1", segment_index=0))
    assert first == {
        "schema": LATENCY_SCHEMA, "turn_id": 1, "dialog_id": "d1", "segment_index": 0, "turn_seq": 1, "cold_start": True,
    }
    second = probe.tags_for(TimingIdentity(turn_id=2))
    assert (second["turn_seq"], second["cold_start"]) == (2, False)
    unknown = probe.tags_for(TimingIdentity(turn_id=9))
    assert (unknown["turn_id"], unknown["turn_seq"], unknown["cold_start"]) == (9, None, None)
    probe.reset()
    assert probe.tags_for(TimingIdentity(turn_id=1))["turn_seq"] is None


def test_timed_calls_carry_the_identity_of_their_scope_and_their_own_fields(probe, caplog, monkeypatch) -> None:
    monkeypatch.setattr(turn_latency, "latency_probe", probe)
    probe.begin_turn(1, source="user")
    probe.begin_turn(2, source="user")

    log_timed_call(STAGE_CUES_CALL_EVENT, 0.1234, outcome="ok")
    with timing_scope(TimingIdentity(turn_id=1, dialog_id="d1")):
        log_timed_call(STAGE_CUES_CALL_EVENT, 0.5, outcome="timeout")

    unbound, bound = _records(caplog, STAGE_CUES_CALL_EVENT)
    assert (unbound.duration_ms, unbound.outcome, unbound.turn_id, unbound.turn_seq, unbound.cold_start) == (
        123.4, "ok", None, None, None,
    )
    assert (bound.duration_ms, bound.turn_id, bound.dialog_id, bound.turn_seq, bound.cold_start) == (
        500.0, 1, "d1", 1, True,
    )
    assert bound.schema == LATENCY_SCHEMA


def test_milliseconds_never_goes_negative() -> None:
    assert milliseconds(-1.0) == 0.0
    assert milliseconds(0.00049) == 0.5
