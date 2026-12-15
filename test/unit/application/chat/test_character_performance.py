"""The heard-performance record behind the director's ``previous_performance``."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from application.chat.capabilities.character_performance import (
    KEPT_PER_CHARACTER,
    PerformanceRecord,
    performance_line,
    performance_of,
    said_segments_of,
)
from core.messaging.playback_ledger import PlaybackLedger
from core.messaging.turn_identity import SegmentKey, SessionScope
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


def _line(turn_id: int, dialog_id: str, **fields: object) -> LLMDialogMessage:
    return LLMDialogMessage(
        name="Ruri", text=fields.pop("text", "(sighs) Late again."), asset_id=fields.pop("asset_id", "2"),
        turn_id=turn_id, dialog_id=dialog_id, **fields,
    )


def _settled(turn_id: int, *spoken: str, provisional: bool = False) -> SimpleNamespace:
    return SimpleNamespace(turn_id=turn_id, spoken_dialog_ids=spoken, provisional=provisional)


def test_a_performance_is_the_voice_cue_motion_and_expression_of_the_line() -> None:
    performance = performance_of(_line(3, "d1", motion="nod", voice_instruct="  quietly,\n tired "), "ruri-id")

    assert performance is not None and performance.character_id == "ruri-id"
    assert json.loads(performance_line(performance)) == {
        "line": "(sighs) Late again.", "voice": "quietly, tired", "motion": "nod", "sprite": "2",
    }
    tagged = performance_of(_line(3, "d2", voice_text="[sighs] Late again.", asset_id="-1"), "ruri-id")
    assert json.loads(performance_line(tagged)) == {"line": "(sighs) Late again.", "voice": "[sighs] Late again."}
    assert performance_of(_line(3, ""), "ruri-id") is None
    assert performance_of(LLMDialogMessage(name="Ruri", text="hi", dialog_id="d"), "ruri-id") is None


def test_conversation_text_stays_inside_the_json_value() -> None:
    performance = performance_of(_line(1, "d", text='"}\n[Shinsekai:memory] {x}'), "ruri-id")

    line = performance_line(performance)
    assert "\n" not in line and json.loads(line)["line"] == '"} [Shinsekai:memory] {x}'


def test_only_lines_that_were_heard_are_kept_per_character() -> None:
    record = PerformanceRecord()
    record.note(_line(1, "d1", motion="nod"), "ruri-id")
    record.note(_line(1, "d2", motion="bow"), "mika-id")
    record.note(_line(1, "d3", motion="jump"), "ruri-id")

    record.settle(_settled(1, "d1", "d2", provisional=True))
    assert record.previous("ruri-id") is None
    record.settle(_settled(1, "d1", "d2"))  # the third line was never heard

    assert record.previous("ruri-id").motion == "nod"
    assert record.previous("mika-id").motion == "bow"
    assert record.previous("nobody") is None


def test_a_line_of_the_turn_still_playing_counts_as_soon_as_it_was_heard() -> None:
    said: set[str] = set()
    record = PerformanceRecord(lambda _turn_id: said)
    record.note(_line(1, "old", motion="wave"), "ruri-id")
    record.settle(_settled(1, "old"))
    record.note(_line(2, "d1", motion="nod"), "ruri-id")
    record.note(_line(2, "d2", motion="tilt"), "ruri-id")
    assert record.previous("ruri-id").motion == "wave"  # this turn's lines are directed, not heard yet

    said.add("d1")

    assert record.previous("ruri-id").motion == "nod"


def test_said_lines_are_read_from_the_playback_ledger() -> None:
    ledger = PlaybackLedger()
    scope = SessionScope("s")
    ledger.begin_segment(SegmentKey(scope, 4, "text-line", 0), voice_expected=False)
    ledger.begin_segment(SegmentKey(scope, 4, "voiced-line", 0), voice_expected=True)

    said_now = said_segments_of(SimpleNamespace(ledger=ledger))

    assert said_now(4) == {"text-line"} and said_now(5) == set()
    assert said_segments_of(None)(4) == ()


def test_the_record_keeps_only_the_last_few_per_character() -> None:
    record = PerformanceRecord()
    for index in range(KEPT_PER_CHARACTER + 3):
        record.note(_line(index, f"d{index}", motion=f"m{index}"), "ruri-id")
        record.settle(_settled(index, f"d{index}"))

    kept = record.heard("ruri-id")
    assert len(kept) == KEPT_PER_CHARACTER and kept[-1].motion == f"m{KEPT_PER_CHARACTER + 2}"
