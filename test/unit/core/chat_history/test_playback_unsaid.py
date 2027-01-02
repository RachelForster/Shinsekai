"""What of a settled reply was not heard: the last heard line and every line not heard in full."""

from __future__ import annotations

import pytest

import ai.llm.formats  # noqa: F401 - registers the built-in dialog formats
from core.chat_history.identity import DialogIdentities
from core.chat_history.playback_marks import SaidSegment
from core.chat_history.playback_unsaid import unsaid_reply_lines
from core.messaging.formats.registry import parse_dialog_content
from core.messaging.playback_ledger import ReplyLine

pytestmark = pytest.mark.unit

TURN = "turn-1"
REPLIES = {
    "json_v1": (
        '{"dialog": ['
        '{"character_name": "Alice", "sprite": "01", "speech": "Hi. How are you?"}, '
        '{"character_name": "bgm", "sprite": "2", "speech": ""}, '
        '{"character_name": "Bob", "sprite": "02", "speech": "Fine."}, '
        '{"character_name": "Alice", "sprite": "03", "speech": "Good."}]}'
    ),
    "xml_v1": (
        '<say char="Alice" sprite="01">Hi. How are you?</say>\n'
        '<bgm sprite="2"/>\n'
        '<say char="Bob" sprite="02">Fine.</say>\n'
        '<say char="Alice" sprite="03">Good.</say>'
    ),
    "renpy_v1": (
        'Alice [sprite="01"] "Hi. How are you?"\n'
        'play music 2\n'
        'Bob [sprite="02"] "Fine."\n'
        'Alice [sprite="03"] "Good."'
    ),
}


def _lines(format_id: str) -> tuple[str, str, str]:
    raw = REPLIES[format_id]
    identities = DialogIdentities(TURN)
    ids = [identities.next(item.model_dump(by_alias=True)) for item in parse_dialog_content(raw, format_id=format_id)]
    names = [item.name for item in parse_dialog_content(raw, format_id=format_id)]
    spoken = [dialog_id for dialog_id, name in zip(ids, names) if name in {"Alice", "Bob"}]
    assert len(spoken) == 3, names
    return spoken[0], spoken[1], spoken[2]


def _segments(*flags: bool, texts: tuple[str, ...] = ()) -> list[SaidSegment]:
    return [
        SaidSegment(index, said, final=index == len(flags) - 1, text=texts[index] if texts else "")
        for index, said in enumerate(flags)
    ]


def _unsaid(format_id: str, segments, *, completed: bool):
    return unsaid_reply_lines(
        REPLIES[format_id], format_id=format_id, history_turn_id=TURN, segments=segments, completed=completed,
    )


@pytest.mark.parametrize("format_id", sorted(REPLIES))
def test_a_reply_heard_in_full_has_nothing_unsaid(format_id):
    first, second, third = _lines(format_id)
    segments = {first: _segments(True, True, texts=("Hi.", "How are you?")), second: _segments(True),
                third: _segments(True)}

    assert _unsaid(format_id, segments, completed=True) == (None, ())


@pytest.mark.parametrize("format_id", sorted(REPLIES))
def test_a_line_cut_off_is_quoted_in_full_and_its_heard_part_is_the_tail(format_id):
    first, _second, _third = _lines(format_id)
    segments = {first: _segments(True, False, texts=("Hi.", "How are you?"))}

    tail, unsaid = _unsaid(format_id, segments, completed=False)

    assert tail == ReplyLine("Alice", "Hi.…")
    assert unsaid == (ReplyLine("Alice", "Hi. How are you?"), ReplyLine("Bob", "Fine."), ReplyLine("Alice", "Good."))


@pytest.mark.parametrize("format_id", sorted(REPLIES))
def test_a_failed_middle_line_is_unsaid_and_the_last_heard_line_is_the_tail(format_id):
    first, second, third = _lines(format_id)
    segments = {first: _segments(True, True, texts=("Hi.", "How are you?")), second: _segments(False),
                third: _segments(True, texts=("Good.",))}

    assert _unsaid(format_id, segments, completed=True) == (ReplyLine("Alice", "Good."), (ReplyLine("Bob", "Fine."),))


def test_nothing_heard_leaves_no_tail_and_every_spoken_line_unsaid():
    tail, unsaid = _unsaid("json_v1", {}, completed=False)

    assert tail is None
    assert [line.text for line in unsaid] == ["Hi. How are you?", "Fine.", "Good."]  # the music cue is not a line


def test_narration_is_a_line_but_options_and_stats_are_not():
    raw = (
        '{"dialog": [{"character_name": "NARR", "speech": "Rain falls."}, '
        '{"character_name": "choice", "speech": "Stay / Leave"}, {"character_name": "STAT", "speech": "trust +1"}]}'
    )

    tail, unsaid = unsaid_reply_lines(raw, format_id="json_v1", history_turn_id=TURN, segments={}, completed=False)

    assert (tail, unsaid) == (None, (ReplyLine("NARR", "Rain falls."),))


def test_unparseable_content_has_no_lines_to_quote():
    assert unsaid_reply_lines("{broken", format_id="json_v1", history_turn_id=TURN, segments={}, completed=False) == (
        None, (),
    )
