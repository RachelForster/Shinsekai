"""When the session closes, turns settle on what was heard once playback has stopped, and only once."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.runtime.playback_settlement import PlaybackSettlement
from core.messaging.chat_turn_service import ChatTurnService
from test.unit.application.test_playback_settlement import FIRST, SECOND, _History

pytestmark = pytest.mark.unit


class _Histories(_History):
    def finals(self) -> list[tuple[str, str]]:
        """``(history turn, said content)`` of each final settlement, in order."""
        return [(turn, text) for turn, text, final in self.calls if final]


def _session():
    service, settlement, history = ChatTurnService(), PlaybackSettlement(), _Histories()
    settlement.bind(service, history)
    return service, settlement, history


def _generated(service, settlement, history_turn_id: str):
    turn = service.begin_turn()
    settlement.open_turn(turn.id, history_turn_id)
    service.mark_generation_complete(turn)
    settlement.generation_done(turn.id)
    return turn


def _line(turn, dialog_id: str, audio: str = "a.wav"):
    return SimpleNamespace(
        turn_id=turn.id, dialog_id=dialog_id, segment_index=0, audio_path=audio, is_final_segment=True,
        voice_failed=False,
    )


def _play(settlement, out, playback_id: str) -> None:
    settlement.presenting(out)
    settlement.playback_requested(playback_id)


def test_a_voice_that_finishes_while_the_workers_stop_still_counts_as_heard() -> None:
    service, settlement, history = _session()
    turn = _generated(service, settlement, "h1")
    out = _line(turn, FIRST)
    _play(settlement, out, "p1")

    settlement.hold()
    service.close()
    assert history.calls == []  # its voice may still be playing

    settlement.playback_ended("p1", "finished")  # the workers stop, the short line plays out
    settlement.presented(out, interrupted=False)
    settlement.finish()

    [(history_turn, said)] = history.finals()
    assert history_turn == "h1" and "One. Two." in said and "Three." not in said
    assert settlement.settlement(turn.id).outcome == "closed"


def test_a_superseded_turn_still_presenting_at_close_settles_once_the_workers_stop() -> None:
    service, settlement, history = _session()
    first = _generated(service, settlement, "h1")
    out = _line(first, FIRST)
    _play(settlement, out, "p1")
    second = service.begin_turn()  # the user spoke over it: superseded, its line still on stage
    settlement.open_turn(second.id, "h2")
    assert history.finals() == [] and [turn for turn, _text, _final in history.calls] == ["h1"]

    settlement.hold()
    service.close()
    settlement.playback_ended("p1", "interrupted")
    settlement.presented(out, interrupted=True)
    settlement.finish()

    assert sorted(turn for turn, _text in history.finals()) == ["h1", "h2"]
    assert settlement.settlement(first.id).outcome == "superseded"


def test_a_turn_still_generating_at_close_settles_at_finish_and_late_reports_are_ignored() -> None:
    service, settlement, history = _session()
    turn = service.begin_turn()
    settlement.open_turn(turn.id, "h1")

    settlement.hold()
    service.close()
    settlement.finish()
    assert [turn_id for turn_id, _text in history.finals()] == ["h1"]

    settlement.generation_done(turn.id)  # the worker finishes after the session closed
    later = service.begin_turn()
    settlement.open_turn(later.id, "h2")
    settlement.presenting(_line(later, SECOND))
    settlement.finish()

    assert [turn_id for turn_id, _text in history.finals()] == ["h1"]
    assert settlement.settlement(later.id) is None


def test_without_hold_a_closed_turn_settles_at_once() -> None:
    service, settlement, history = _session()
    _generated(service, settlement, "h1")

    service.close()

    assert [turn_id for turn_id, _text in history.finals()] == ["h1"]
