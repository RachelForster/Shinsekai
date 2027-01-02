"""Every built-in format reads and writes a line's act note, and accepts director-mode lines."""

from __future__ import annotations

import json

import pytest

from ai.llm.formats import JsonDialogFormat, RenpyDslDialogFormat, XmlTagsDialogFormat
from core.messaging.dialog_output import characters_need_no_media, has_valid_dialog_output
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

REPLIES = {
    "json_v1": json.dumps(
        {
            "dialog": [
                {"character_name": "SCENE", "sprite": "02", "speech": ""},
                {"character_name": "Ruri", "act": "轻轻（叹气）", "speech": "好吧。"},
            ]
        },
        ensure_ascii=False,
    ),
    "xml_v1": '<scene sprite="02" />\n<say char="Ruri" act="轻轻（叹气）">好吧。</say>',
    "renpy_v1": 'scene 02\nRuri [act="轻轻（叹气）"] "好吧。"',
}
FORMATS = {"json_v1": JsonDialogFormat(), "xml_v1": XmlTagsDialogFormat(), "renpy_v1": RenpyDslDialogFormat()}


@pytest.mark.parametrize("format_id", list(REPLIES))
def test_the_act_note_is_read_cleaned_and_written_back(format_id: str) -> None:
    fmt = FORMATS[format_id]
    line = next(item for item in fmt.parse_complete(REPLIES[format_id]) if item.name == "Ruri")

    assert fmt.writes_directed_lines is True
    assert line.stage_note == "轻轻 叹气"  # a bracket inside would cut the note short when read
    assert line.text == "好吧。"
    assert str(line.asset_id) == "-1"
    again = next(item for item in fmt.parse_complete(fmt.serialize([line])) if item.name == "Ruri")
    assert again.stage_note == "轻轻 叹气"


@pytest.mark.parametrize("format_id", list(REPLIES))
def test_a_director_mode_reply_is_valid_in_its_session(format_id: str) -> None:
    assert has_valid_dialog_output(
        REPLIES[format_id], format_id=format_id, speaker_requires_media=characters_need_no_media
    )


def test_a_json_line_without_a_sprite_is_only_valid_where_the_director_picks_it() -> None:
    reply = REPLIES["json_v1"]
    assert not has_valid_dialog_output(reply, format_id="json_v1")
    no_scene_id = json.dumps({"dialog": [{"character_name": "SCENE", "sprite": "", "speech": ""}]})
    assert not has_valid_dialog_output(no_scene_id, format_id="json_v1", speaker_requires_media=characters_need_no_media)


def test_a_line_without_a_note_is_written_as_before() -> None:
    line = LLMDialogMessage(name="Ruri", text="好吧。", asset_id="03")
    assert "act" not in json.loads(JsonDialogFormat().serialize([line]))["dialog"][0]
    assert "act=" not in RenpyDslDialogFormat().serialize([line])


def test_the_session_rule_comes_back_when_a_behaviour_drops_its_own() -> None:
    from ai.llm.llm_manager import LLMManager

    manager = LLMManager.__new__(LLMManager)
    manager._default_media_policy = characters_need_no_media
    manager._loop = type("Loop", (), {"speaker_requires_media": None, "bound_speakers": ()})()

    manager.set_speaker_media_policy(lambda _name: True, ("Ruri",))
    assert manager._loop.speaker_requires_media("Mio") is True
    manager.set_speaker_media_policy(None, ())
    assert manager._loop.speaker_requires_media is characters_need_no_media
