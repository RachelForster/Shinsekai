"""Each presented segment settles once, on what really reached the user."""

from __future__ import annotations

import threading

import pytest

from core.messaging.playback_ledger import PlaybackLedger, SegmentState
from core.messaging.turn_identity import PlaybackAttemptRef, SegmentKey, SessionScope

pytestmark = pytest.mark.unit

SCOPE = SessionScope("session", "main", 0)


def _key(index: int = 0, *, turn: int = 1, dialog: str = "d1") -> SegmentKey:
    return SegmentKey(SCOPE, turn, dialog, index)


def _voiced(ledger: PlaybackLedger, key: SegmentKey, playback_id: str, state: str) -> None:
    ledger.begin_segment(key, voice_expected=True, final=False)
    assert ledger.attempt_started(PlaybackAttemptRef(key, playback_id))
    ledger.attempt_ended(playback_id, state)
    ledger.end_segment(key, interrupted=state == "interrupted")


def test_text_is_said_once_shown_and_a_voice_only_once_it_finished():
    ledger = PlaybackLedger()
    assert ledger.begin_segment(_key(dialog="text"), voice_expected=False).said
    voiced = ledger.begin_segment(_key(), voice_expected=True)
    assert voiced.state is SegmentState.PRESENTING and not voiced.said
    ledger.attempt_started(PlaybackAttemptRef(_key(), "p1"))

    assert ledger.attempt_ended("p1", "finished") is True
    assert ledger.end_segment(_key(), interrupted=False).state is SegmentState.FINISHED


def test_success_fail_success_keeps_both_finished_segments():
    ledger = PlaybackLedger()
    _voiced(ledger, _key(0), "p0", "finished")
    ledger.begin_segment(_key(1), voice_expected=False, voice_failed=True, final=False)
    _voiced(ledger, _key(2), "p2", "finished")

    states = [record.state for record in ledger.close_turn(1)]

    assert states == [SegmentState.FINISHED, SegmentState.FAILED, SegmentState.FINISHED]


def test_a_late_or_repeated_receipt_only_touches_its_own_attempt():
    ledger = PlaybackLedger()
    key = _key()
    ledger.begin_segment(key, voice_expected=True)
    ledger.attempt_started(PlaybackAttemptRef(key, "old"))
    ledger.attempt_started(PlaybackAttemptRef(key, "new"))

    assert ledger.attempt_ended("old", "finished") is False  # not the latest attempt
    assert ledger.attempt_ended("new", "interrupted") is True
    assert ledger.attempt_ended("new", "finished") is False
    record = ledger.end_segment(key, interrupted=True)

    assert record.state is SegmentState.INTERRUPTED
    assert dict(record.attempts) == {"old": "finished", "new": "interrupted"}
    ledger.close_turn(1)
    assert ledger.attempt_ended("new", "finished") is False  # after the turn settled
    assert ledger.attempt_started(PlaybackAttemptRef(key, "later")) is False


def test_a_skip_is_read_but_a_stop_is_not():
    ledger = PlaybackLedger()
    skipped, stopped = _key(0), _key(1)
    for key, playback_id in ((skipped, "s"), (stopped, "t")):
        ledger.begin_segment(key, voice_expected=True)
        ledger.attempt_started(PlaybackAttemptRef(key, playback_id))
    ledger.request_skip(skipped)

    ledger.attempt_ended("s", "interrupted")
    ledger.attempt_ended("t", "interrupted")

    assert [r.state for r in ledger.close_turn(1)] == [SegmentState.SKIPPED, SegmentState.INTERRUPTED]


def test_a_voice_that_never_started_is_text_unless_a_stop_cut_it():
    ledger = PlaybackLedger()
    ledger.begin_segment(_key(0), voice_expected=True)
    ledger.begin_segment(_key(1), voice_expected=True)
    ledger.begin_segment(_key(2), voice_expected=True)
    ledger.request_skip(_key(2))

    assert ledger.end_segment(_key(0), interrupted=False).state is SegmentState.SHOWN
    assert ledger.end_segment(_key(1), interrupted=True).state is SegmentState.UNPLAYED
    assert ledger.end_segment(_key(2), interrupted=True).state is SegmentState.SHOWN
    assert ledger.end_segment(_key(9), interrupted=False) is None


def test_interrupted_after_generation_settles_open_segments_as_unheard():
    ledger = PlaybackLedger()
    _voiced(ledger, _key(0), "p0", "finished")
    ledger.begin_segment(_key(1), voice_expected=True)
    ledger.attempt_started(PlaybackAttemptRef(_key(1), "p1"))
    ledger.begin_segment(_key(0, dialog="d2"), voice_expected=True)
    assert [r.state for r in ledger.turn_segments(1)][1] is SegmentState.PRESENTING

    records = ledger.close_turn(1)

    assert [r.state for r in records] == [SegmentState.FINISHED, SegmentState.INTERRUPTED, SegmentState.UNPLAYED]
    assert ledger.turn_segments(1) == ()


def test_begin_is_idempotent_and_turns_stay_apart():
    ledger = PlaybackLedger()
    first = ledger.begin_segment(_key(), voice_expected=False)
    assert ledger.begin_segment(_key(), voice_expected=True) == first
    ledger.begin_segment(_key(turn=2), voice_expected=False)
    assert len(ledger.close_turn(1)) == 1 and len(ledger.turn_segments(2)) == 1
    assert ledger.attempt_started(PlaybackAttemptRef(_key(turn=3), "x")) is False
    assert ledger.attempt_ended("unknown", "finished") is False


def test_concurrent_receipts_settle_a_segment_exactly_once():
    ledger = PlaybackLedger()
    key = _key()
    ledger.begin_segment(key, voice_expected=True)
    ledger.attempt_started(PlaybackAttemptRef(key, "p"))
    results: list[bool] = []
    threads = [
        threading.Thread(target=lambda s=state: results.append(ledger.attempt_ended("p", s)))
        for state in ("finished", "interrupted", "failed", "timed_out") * 4
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert results.count(True) == 1
    assert ledger.close_turn(1)[0].state in {
        SegmentState.FINISHED, SegmentState.INTERRUPTED, SegmentState.FAILED, SegmentState.TIMED_OUT,
    }
