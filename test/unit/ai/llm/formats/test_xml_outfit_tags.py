"""An outfit tag of its own, which models sometimes write, dresses the next line."""

from __future__ import annotations

import pytest

from ai.llm.formats import resolve_dialog_format

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    "tag",
    ['<switch_outfit name="居家毛衣" />', "<outfit>居家毛衣</outfit>", '<change_outfit to="居家毛衣"></change_outfit>'],
)
def test_an_outfit_tag_dresses_the_next_line_once(tag) -> None:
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
