"""The model reads back only what playback confirmed; the three real formats survive the rebuild."""

from __future__ import annotations

import pytest

import ai.llm.formats  # noqa: F401 - registers the built-in dialog formats
from core.chat_history.identity import DialogIdentities
from core.chat_history.playback_marks import (
    PLAYBACK_PENDING,
    PLAYBACK_SPOKEN,
    SaidSegment,
    rebuild_said_content,
    said_line_text,
    said_message_view,
)
from core.messaging.formats.registry import parse_dialog_content

pytestmark = pytest.mark.unit

TURN = "turn-1"
REPLIES = {
    "json_v1": (
        '{"dialog": ['
        '{"character_name": "Alice", "sprite": "01", "speech": "Hi. How are you?"}, '
        '{"character_name": "Bob", "sprite": "02", "speech": "Fine."}, '
        '{"character_name": "Alice", "sprite": "03", "speech": "Good."}]}'
    ),
    "xml_v1": (
        '<say char="Alice" sprite="01">Hi. How are you?</say>\n'
        '<say char="Bob" sprite="02">Fine.</say>\n'
        '<say char="Alice" sprite="03">Good.</say>'
    ),
    "renpy_v1": (
        'Alice [sprite="01"] "Hi. How are you?"\n'
        'Bob [sprite="02"] "Fine."\n'
        'Alice [sprite="03"] "Good."'
    ),
}


def _ids(content: str, format_id: str) -> list[str]:
    identities = DialogIdentities(TURN)
    return [identities.next(item.model_dump(by_alias=True)) for item in parse_dialog_content(content, format_id=format_id)]


def _said(*flags: bool, texts: tuple[str, ...] = ()) -> list[SaidSegment]:
    return [
        SaidSegment(index, said, final=index == len(flags) - 1, text=texts[index] if texts else "")
        for index, said in enumerate(flags)
    ]


@pytest.mark.parametrize("format_id", sorted(REPLIES))
def test_a_fully_heard_reply_is_left_exactly_as_written(format_id):
    raw = REPLIES[format_id]
    first, second, third = _ids(raw, format_id)
    segments = {first: _said(True, True, texts=("Hi.", "How are you?")), second: _said(True), third: _said(True)}

    assert rebuild_said_content(raw, format_id=format_id, history_turn_id=TURN, segments=segments, completed=True) == raw


@pytest.mark.parametrize("format_id", sorted(REPLIES))
def test_parse_rebuild_parse_keeps_heard_lines_and_cuts_the_rest(format_id):
    raw = REPLIES[format_id]
    first, second, _third = _ids(raw, format_id)
    segments = {first: _said(True, False, texts=("Hi.", "How are you?")), second: _said(True)}

    said = rebuild_said_content(raw, format_id=format_id, history_turn_id=TURN, segments=segments, completed=False)
    reparsed = parse_dialog_content(said, format_id=format_id)

    assert [(item.name, item.text) for item in reparsed] == [("Alice", "Hi.…"), ("Bob", "Fine.")]
    assert [str(item.asset_id) for item in reparsed] == ["01", "02"]
    again = rebuild_said_content(said, format_id=format_id, history_turn_id=TURN, segments={}, completed=True)
    assert again == said


def test_a_failed_middle_segment_keeps_the_later_finished_one():
    assert said_line_text(_said(True, False, True, texts=("One.", "Two.", "Three."))) == "One.…Three."
    assert said_line_text(_said(False, True, texts=("One.", "Two."))) == "…Two."
    assert said_line_text(_said(True, True)) is None
    assert said_line_text(_said(False, False)) == ""


def test_a_line_cut_before_its_last_segment_was_presented_is_partial():
    presented = [SaidSegment(0, True, final=False, text="你好。"), SaidSegment(1, True, final=False, text="再见。")]
    assert said_line_text(presented) == "你好。再见。…"
    assert said_line_text([SaidSegment(0, True, final=False, text="")]) == ""


def test_unpresented_lines_count_only_before_a_presented_one_or_when_the_turn_completed():
    raw = REPLIES["json_v1"]
    _first, second, _third = _ids(raw, "json_v1")
    said = rebuild_said_content(
        raw, format_id="json_v1", history_turn_id=TURN, segments={second: _said(True)}, completed=False
    )
    assert [item.text for item in parse_dialog_content(said)] == ["Hi. How are you?", "Fine."]
    assert rebuild_said_content(raw, format_id="json_v1", history_turn_id=TURN, segments={}, completed=False) == ""
    assert rebuild_said_content("not dialog", format_id="json_v1", history_turn_id=TURN, segments={}, completed=True) == "not dialog"


def test_the_said_view_hides_unconfirmed_replies_and_merges_the_users_around_them():
    messages = [
        {"role": "system", "content": "sys"},
        {"role": "user", "content": "first", "_chatTurnId": "a"},
        {"role": "assistant", "content": "written", PLAYBACK_PENDING: True},
        {"role": "user", "content": "second", "_chatTurnId": "b"},
        {"role": "assistant", "content": "full", PLAYBACK_PENDING: True, PLAYBACK_SPOKEN: "part"},
        {"role": "user", "content": "third"},
        {"role": "assistant", "content": "nothing", PLAYBACK_SPOKEN: ""},
        {"role": "user", "content": [{"type": "text", "text": "fourth"}]},
    ]

    view = said_message_view(messages)

    assert view == [
        {"role": "system", "content": "sys"},
        {"role": "user", "content": "first\n\nsecond", "_chatTurnId": "b"},
        {"role": "assistant", "content": "part"},
        {"role": "user", "content": "third"},
        {"role": "user", "content": [{"type": "text", "text": "fourth"}]},
    ]
    assert messages[4][PLAYBACK_SPOKEN] == "part"  # the stored history is untouched
    plain = [{"role": "user", "content": "x"}]
    assert said_message_view(plain) is plain
