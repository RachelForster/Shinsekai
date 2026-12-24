"""Action notes: where one starts and ends, and who gets to see it."""

from __future__ import annotations

import pytest

from core.chat_history.models import render_messages_to_ui_history
from core.chat_history.text import chat_history_to_turns
from core.messaging.formats.registry import resolve_dialog_format
from core.messaging.stage_notes import (
    STAGE_NOTES_HIDDEN,
    line_with_note,
    short_note,
    split_leading_note,
    take_leading_note,
)
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("（轻轻叹气）今天辛苦啦。", ("轻轻叹气", "今天辛苦啦。")),
        ("(sighs) (leans back) Late again.", ("sighs，leans back", "Late again.")),
        ("图（181.3KB）发给你了。", ("", "图（181.3KB）发给你了。")),
        ("（笑）图（181.3KB）发给你了。", ("笑", "图（181.3KB）发给你了。")),
        ("（没有写完", ("", "（没有写完")),
    ],
)
def test_only_a_bracket_in_front_of_the_words_is_a_note(text, expected) -> None:
    assert split_leading_note(text) == expected


def test_a_leading_bracket_moves_to_the_note_and_the_director_reads_it_as_before() -> None:
    line = take_leading_note(LLMDialogMessage(name="Ruri", text="（轻轻叹气）今天辛苦啦。", asset_id="-1"))

    assert (line.text, line.stage_note) == ("今天辛苦啦。", "轻轻叹气")
    assert line_with_note(line) == "（轻轻叹气）今天辛苦啦。"
    assert "stage_note" not in line.model_dump(by_alias=True)


def test_a_line_that_is_only_a_note_stays_visible() -> None:
    line = LLMDialogMessage(name="Ruri", text="（托着腮看窗外）", asset_id="-1")
    assert take_leading_note(line) is line


def test_short_note_keeps_one_clause_or_nothing() -> None:
    assert short_note("轻手轻脚凑近桌边，忍不住弯起眼角") == "轻手轻脚凑近桌边"
    assert short_note("轻手轻脚凑近桌边看了眼毫无动静的屏幕，忍不住弯起眼角") == ""
    assert short_note("**笑**") == "笑"


def test_a_marked_reply_hides_its_notes_in_the_record_and_an_older_one_does_not() -> None:
    content = '<say char="Ruri" sprite="-1">（轻轻叹气）图（1KB）好了。</say>'
    stored = {"role": "assistant", "content": content, "_chatTurnId": "t", "_chatOutputFormat": "xml_v1"}
    marked = {**stored, STAGE_NOTES_HIDDEN: True}

    (shown,), (older,) = render_messages_to_ui_history([marked]), render_messages_to_ui_history([stored])
    assert "轻轻叹气" not in shown and "图（1KB）好了。" in shown
    assert "（轻轻叹气）" in older
    # The line keeps its identity, so its voice and replay are still found.
    assert shown.split("'")[1] == older.split("'")[1]
    assert chat_history_to_turns([marked])[0]["text"].endswith(": 图（1KB）好了。")


def test_xml_reads_the_act_note_and_writes_it_back() -> None:
    fmt = resolve_dialog_format("xml_v1")
    (line,) = fmt.parse_complete('<say char="Ruri" sprite="-1" act="（轻轻）叹气">今天辛苦啦。</say>')

    assert (line.stage_note, line.text) == ("轻轻 叹气", "今天辛苦啦。")
    assert 'act="轻轻 叹气"' in fmt.serialize([line])


@pytest.mark.parametrize(
    "tag",
    ['<switch_outfit name="居家毛衣" />', '<outfit>居家毛衣</outfit>', '<change_outfit to="居家毛衣"></change_outfit>'],
)
def test_an_outfit_tag_of_its_own_dresses_the_next_line_once(tag) -> None:
    fmt = resolve_dialog_format("xml_v1")
    reply = f'{tag}\n<say char="Ruri" sprite="-1">早。</say><say char="Ruri" sprite="-1">好。</say>'
    whole = fmt.parse_complete(reply)
    parser, streamed = fmt.create_stream_parser(), []
    for char in reply:
        streamed.extend(parser.feed(char))
    streamed.extend(parser.flush())

    assert [(item.text, item.outfit) for item in whole] == [("早。", "居家毛衣"), ("好。", "")]
    assert [(item.text, item.outfit) for item in streamed] == [(item.text, item.outfit) for item in whole]


def test_the_outfit_attribute_of_the_line_wins_over_a_tag() -> None:
    (line,) = resolve_dialog_format("xml_v1").parse_complete(
        '<switch_outfit name="睡裙"/><say char="Ruri" sprite="-1" outfit="居家毛衣">早。</say>'
    )
    assert line.outfit == "居家毛衣"
