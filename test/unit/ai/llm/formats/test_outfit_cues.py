"""An outfit change written on its own dresses the next line, the same way in every format."""

from __future__ import annotations

import json
from typing import Any

import pytest

from ai.llm.formats import resolve_dialog_format
from core.messaging.dialog_output import has_valid_dialog_output, parse_and_validate_dialog_output
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


def _xml_say(char: str, text: str, outfit: str = "") -> str:
    extra = f' outfit="{outfit}"' if outfit else ""
    return f'<say char="{char}" sprite="-1"{extra}>{text}</say>'


def _json_say(char: str, text: str, outfit: str = "") -> dict[str, Any]:
    item = {"character_name": char, "speech": text, "sprite": "-1"}
    return {**item, "outfit": outfit} if outfit else item


def _renpy_say(char: str, text: str, outfit: str = "") -> str:
    extra = f' [outfit="{outfit}"]' if outfit else ""
    return f'{char}{extra} "{text}"'


SAY = {"xml_v1": _xml_say, "json_v1": _json_say, "renpy_v1": _renpy_say}
NARR = {
    "xml_v1": lambda text: f"<narr>{text}</narr>",
    "json_v1": lambda text: {"character_name": "NARR", "speech": text},
    "renpy_v1": lambda text: f'narr "{text}"',
}
def _xml_cue(char: str = "") -> str:
    extra = f' char="{char}"' if char else ""
    return f'<switch_outfit{extra} name="居家毛衣"/>'


def _json_cue(char: str = "") -> dict[str, Any]:
    return {"switch_outfit": "居家毛衣", **({"character_name": char} if char else {})}


def _renpy_cue(char: str = "") -> str:
    return f'switch_outfit {char} "居家毛衣"' if char else 'switch_outfit "居家毛衣"'


CUE = {"xml_v1": _xml_cue, "json_v1": _json_cue, "renpy_v1": _renpy_cue}  # 居家毛衣, for anyone or one character
FORMATS = tuple(SAY)


def _reply(format_id: str, parts: list[Any]) -> str:
    if format_id == "json_v1":
        return json.dumps({"dialog": parts}, ensure_ascii=False)
    return "\n".join(parts)


def _parse_both_ways(format_id: str, reply: str) -> list[tuple[str, str, str]]:
    """Lines of ``reply`` parsed whole, after checking a stream of single characters gives the same."""
    fmt = resolve_dialog_format(format_id)
    whole = [(item.name, item.text, item.outfit) for item in fmt.parse_complete(reply)]
    parser, streamed = fmt.create_stream_parser(), []
    for char in reply:
        streamed.extend(parser.feed(char))
    streamed.extend(parser.flush())
    assert [(item.name, item.text, item.outfit) for item in streamed] == whole
    assert parser.parse_failures == 0
    return whole


CUE_FORMS = [
    ("xml_v1", '<switch_outfit name="居家毛衣" />'),
    ("xml_v1", "<outfit>居家毛衣</outfit>"),
    ("xml_v1", '<change_outfit to="居家毛衣"></change_outfit>'),
    ("json_v1", {"switch_outfit": "居家毛衣"}),
    ("json_v1", {"outfit": "居家毛衣"}),
    ("json_v1", {"type": "switch_outfit", "name": "居家毛衣"}),
    ("json_v1", {"action": "change_outfit", "outfit": "居家毛衣"}),
    ("renpy_v1", 'switch_outfit "居家毛衣"'),
    ("renpy_v1", "outfit: 居家毛衣"),
    ("renpy_v1", '$ outfit = "居家毛衣"'),
    ("renpy_v1", 'change_outfit("居家毛衣")'),
    ("renpy_v1", 'set_outfit [name="居家毛衣"]'),
]


@pytest.mark.parametrize(("format_id", "cue"), CUE_FORMS)
def test_a_cue_dresses_the_next_line_once(format_id: str, cue: Any) -> None:
    say = SAY[format_id]
    reply = _reply(format_id, [cue, say("Ruri", "早。"), say("Ruri", "好。")])

    assert _parse_both_ways(format_id, reply) == [("Ruri", "早。", "居家毛衣"), ("Ruri", "好。", "")]


@pytest.mark.parametrize("format_id", FORMATS)
def test_the_outfit_of_the_line_wins_over_a_cue(format_id: str) -> None:
    say = SAY[format_id]
    reply = _reply(format_id, [CUE[format_id](), say("Ruri", "早。", outfit="睡裙"), say("Ruri", "好。")])

    assert _parse_both_ways(format_id, reply) == [("Ruri", "早。", "睡裙"), ("Ruri", "好。", "")]


@pytest.mark.parametrize("format_id", FORMATS)
def test_a_cue_for_one_character_waits_for_that_character(format_id: str) -> None:
    say = SAY[format_id]
    reply = _reply(format_id, [CUE[format_id]("Ruri"), say("Aoi", "嗯。"), say("Ruri", "早。")])

    assert _parse_both_ways(format_id, reply) == [("Aoi", "嗯。", ""), ("Ruri", "早。", "居家毛衣")]


@pytest.mark.parametrize("format_id", FORMATS)
def test_narration_does_not_take_a_cue(format_id: str) -> None:
    reply = _reply(format_id, [CUE[format_id](), NARR[format_id]("清晨。"), SAY[format_id]("Ruri", "早。")])

    assert _parse_both_ways(format_id, reply) == [("NARR", "清晨。", ""), ("Ruri", "早。", "居家毛衣")]


@pytest.mark.parametrize("format_id", FORMATS)
def test_a_reply_with_a_cue_is_still_valid(format_id: str) -> None:
    reply = _reply(format_id, [CUE[format_id](), SAY[format_id]("Ruri", "早。")])

    assert has_valid_dialog_output(reply, format_id=format_id)
    valid, items = parse_and_validate_dialog_output(reply, format_id=format_id)
    assert valid and [(item["character_name"], item["outfit"]) for item in items] == [("Ruri", "居家毛衣")]
    assert not has_valid_dialog_output(_reply(format_id, [CUE[format_id]()]), format_id=format_id)


def test_a_json_line_that_changes_the_sprite_is_not_taken_for_a_cue() -> None:
    reply = _reply("json_v1", [{"character_name": "Ruri", "speech": "", "sprite": "02", "switch_outfit": "居家毛衣"}])

    (line,) = resolve_dialog_format("json_v1").parse_complete(reply)

    assert (line.name, str(line.asset_id), line.outfit) == ("Ruri", "02", "")


def test_a_renpy_speaker_named_like_an_outfit_statement_round_trips() -> None:
    fmt = resolve_dialog_format("renpy_v1")
    line = LLMDialogMessage(character_name="Outfit", speech="你好。", sprite="-1")

    (parsed,) = fmt.parse_complete(fmt.serialize([line]))

    assert (parsed.name, parsed.text, parsed.outfit) == ("Outfit", "你好。", "")
