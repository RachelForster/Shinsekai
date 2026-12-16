"""Who writes what: she writes lines and a short note, the director picks the expression."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.capabilities.contracts import StartupCapabilityContext
from application.chat.capabilities.outfit import OutfitRuntimeController
from application.chat.capabilities.stage_notes import StageNotesSessionCapability, restage_reply
from config.models import ApiConfig, Character, Sprite
from sdk.hooks import BeforeChatContext

pytestmark = pytest.mark.unit

PAST = (
    '<say char="Ruri" sprite="1">（轻轻叹气，慢慢靠回椅子里）图（1KB）好了。</say>\n'
    '<say char="Ruri" sprite="12" outfit="睡裙">（捧着温热的马克杯坐在桌边悄悄支起耳朵听动静）早。</say>\n'
    '<say char="Ruri" sprite="3">（托着腮）</say>\n'
    '<choice><option>好</option></choice>'
)


def _provider(*, director: bool = True, output_format: str = "xml_v1", adapter: object | None = SimpleNamespace()):
    config = SimpleNamespace(
        config=SimpleNamespace(
            api_config=ApiConfig(stage_director_enabled=director),
            system_config=SimpleNamespace(ui_language="zh_CN"),
        )
    )
    capability = StageNotesSessionCapability()
    capability.on_llm_ready(
        StartupCapabilityContext(
            args=SimpleNamespace(output_format=output_format, media_selection_mode="indexed"),
            config=config,
            llm_adapter=None,
            llm_manager=None,
            plugin_manager=None,
            hook_dispatcher=None,
            character_names=("Ruri",),
            tts_manager=SimpleNamespace(tts_adapter=adapter),
        )
    )
    (provider,) = capability.turn_context_providers()
    return provider


def _request(content: str = PAST) -> BeforeChatContext:
    messages = [{"role": "user", "content": "嗨"}, {"role": "assistant", "content": content}]
    return BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=True)


def test_past_lines_are_restaged_and_nothing_else_changes() -> None:
    assert restage_reply(PAST) == (
        '<say char="Ruri" sprite="-1" act="轻轻叹气">图（1KB）好了。</say>\n'
        '<say char="Ruri" sprite="-1" outfit="睡裙">早。</say>\n'
        "\n"
        '<choice><option>好</option></choice>'
    )
    assert restage_reply(restage_reply(PAST)) == restage_reply(PAST)


def test_a_reply_of_nothing_but_a_note_and_other_formats_stay_as_written() -> None:
    only_note = '<say char="Ruri" sprite="3">（托着腮）</say>'
    json_reply = '{"dialog": [{"character_name": "Ruri", "speech": "（笑）好", "sprite": "3"}]}'
    assert restage_reply(only_note) == only_note
    assert restage_reply(json_reply) == json_reply


def test_the_block_is_added_once_however_many_rounds_the_turn_takes() -> None:
    provider, request = _provider(), _request()
    provider.before_chat(request)
    provider.before_chat(request)

    blocks = [m["content"] for m in request.messages if m["role"] == "system"]
    assert len(blocks) == 1
    assert blocks[0].startswith("[Shinsekai:stage_notes]")
    assert '<say char="Ruri" sprite="-1" act="轻轻叹气">' in blocks[0]
    assert "（轻轻叹气" not in request.messages[1]["content"]


@pytest.mark.parametrize("options", [{"director": False}, {"output_format": "json_v1"}, {"adapter": None}])
def test_without_a_director_to_read_them_nothing_changes(options) -> None:
    request = _request()
    _provider(**options).before_chat(request)
    assert [m["content"] for m in request.messages] == ["嗨", PAST]


def test_a_failed_outfit_change_is_told_once_and_numbers_are_left_out(tmp_path) -> None:
    sprites = []
    for group in ("睡裙", "居家毛衣"):
        path = tmp_path / f"{len(sprites)}.png"
        path.write_bytes(b"x")
        sprites.append(Sprite(path=path, group=group))
    char = Character(
        name="Ruri", color="#8a7cf0", sprite_prefix="ruri", sprites=sprites,
        sprite_groups=["睡裙", "居家毛衣"], default_sprite_group="睡裙",
    )
    controller = OutfitRuntimeController()
    controller.initialize(
        SimpleNamespace(
            config=SimpleNamespace(characters=[char], system_config=SimpleNamespace(ui_language="zh_CN")),
            get_character_by_name=lambda name: char if name == char.name else None,
        ),
        character_names=["Ruri"], output_format="xml_v1",
    )
    listed = controller.format_before_chat_message()
    controller.director_picks_expressions = lambda: True

    assert controller.apply_streamed_outfit_switch(char, "泳装") == (False, "睡裙")
    assert "没有成功" not in controller.format_before_chat_message()
    controller.begin_turn()
    told = controller.format_before_chat_message()
    assert "Ruri 上一次换装没有成功" in told and "「睡裙」" in told
    assert controller.format_before_chat_message() == told  # every request of the turn
    controller.begin_turn()
    assert "没有成功" not in controller.format_before_chat_message()

    assert "可用 sprite" in listed and "可用 sprite" not in told
    assert controller.apply_streamed_outfit_switch(char, "居家毛衣") == (True, "居家毛衣")
