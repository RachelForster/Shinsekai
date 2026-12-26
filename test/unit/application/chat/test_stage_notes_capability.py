"""Who writes what: she writes lines and a short note, the director picks the expression."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.capabilities.contracts import StartupCapabilityContext
from application.chat.capabilities.outfit import OutfitRuntimeController
from application.chat.capabilities.stage_notes import StageNotesSessionCapability, restage_reply
from application.chat.dialog_media.director_mode import DirectorMode
from config.models import ApiConfig, Character, Sprite
from core.chat_history.identity import CHAT_OUTPUT_FORMAT
from sdk.hooks import BeforeChatContext

pytestmark = pytest.mark.unit

PAST = (
    '<say char="Ruri" sprite="1">（轻轻叹气，慢慢靠回椅子里）图（1KB）好了。</say>\n'
    '<say char="Ruri" sprite="12" outfit="睡裙">（捧着温热的马克杯坐在桌边悄悄支起耳朵听动静）早。</say>\n'
    '<say char="Ruri" sprite="3">（托着腮）</say>\n'
    '<choice><option>好</option></choice>'
)


def _provider(
    *,
    director: bool = True,
    output_format: str = "xml_v1",
    adapter: object | None = SimpleNamespace(),
    mode: DirectorMode | None = None,
    media: str = "indexed",
    player: str = "",
):
    config = SimpleNamespace(
        config=SimpleNamespace(
            api_config=ApiConfig(stage_director_enabled=director),
            system_config=SimpleNamespace(ui_language="zh_CN"),
        )
    )
    capability = StageNotesSessionCapability()
    capability.on_llm_ready(
        StartupCapabilityContext(
            args=SimpleNamespace(
                output_format=output_format, media_selection_mode=media, director_mode=mode, player_character=player
            ),
            config=config,
            llm_adapter=None,
            llm_manager=None,
            plugin_manager=None,
            hook_dispatcher=None,
            character_names=("Mio", "Ruri") if player else ("Ruri",),
            tts_manager=SimpleNamespace(tts_adapter=adapter),
        )
    )
    (provider,) = capability.turn_context_providers()
    return provider


def _request(content: str = PAST, **message: str) -> BeforeChatContext:
    messages = [{"role": "user", "content": "嗨"}, {"role": "assistant", "content": content, **message}]
    return BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=True)


def test_past_lines_are_restaged_and_nothing_else_changes() -> None:
    assert restage_reply(PAST, written_format="xml_v1") == (
        '<say char="Ruri" act="轻轻叹气">图（1KB）好了。</say>\n'
        '<say char="Ruri" outfit="睡裙">早。</say>\n'  # a note too long to shorten is dropped
        "\n"
        '<choice><option>好</option></choice>'
    )
    once = restage_reply(PAST, written_format="xml_v1")
    assert restage_reply(once, written_format="xml_v1") == once


def test_a_made_up_sprite_name_is_not_shown_to_her_again() -> None:
    past = '<narr>夜深了。</narr>\n<say char="Ruri" sprite="pajama_water">早点睡。</say>'
    assert restage_reply(past) == '<narr>夜深了。</narr>\n<say char="Ruri">早点睡。</say>'


def test_a_reply_of_nothing_but_a_note_and_text_that_is_no_reply_stay_as_written() -> None:
    only_note = '<say char="Ruri" sprite="3">（托着腮）</say>'
    assert restage_reply(only_note, written_format="xml_v1") == only_note
    assert restage_reply("嗯 <say", written_format="xml_v1") == "嗯 <say"


@pytest.mark.parametrize(
    ("written_format", "past", "now"),
    [
        (
            "json_v1",
            '{"dialog": [{"character_name": "Ruri", "speech": "（笑）好", "sprite": "3", "motion": "nod"}, '
            '{"character_name": "Ruri", "speech": "", "sprite": "LEAVE"}]}',
            '{"dialog": [{"character_name": "Ruri", "speech": "好", "act": "笑"}, '
            '{"character_name": "Ruri", "speech": "", "sprite": "LEAVE"}]}',
        ),
        ("renpy_v1", 'Ruri [sprite="03", motion="nod"] "（笑）好"\nhide Ruri', 'Ruri [act="笑"] "好"\nhide Ruri'),
    ],
)
def test_every_format_is_restaged_in_its_own_form(written_format: str, past: str, now: str) -> None:
    assert restage_reply(past, written_format=written_format) == now
    assert restage_reply(past) == now  # a reply saved without its format is recognised
    assert restage_reply(now, written_format=written_format) == now


def test_the_player_keeps_its_sprite_and_is_told_so() -> None:
    past = '<say char="Mio" sprite="2" motion="nod">（笑）嗯。</say>\n<say char="Ruri" sprite="1">好。</say>'
    request = _request(past)
    _provider(player="Mio").before_chat(request)

    assert request.messages[1]["content"] == (
        '<say char="Mio" sprite="2" motion="nod">（笑）嗯。</say>\n<say char="Ruri">好。</say>'
    )
    block = request.messages[-1]["content"]
    assert "主控「Mio」不受此限" in block
    assert '示例：<say char="Ruri" act="轻轻叹气">台词</say>' in block  # her example, not the player's


@pytest.mark.parametrize(
    ("output_format", "act_rule", "example"),
    [
        ("json_v1", '"act": "轻轻叹气"', '{"dialog": [{"character_name": "Ruri", "speech": "台词", "act": "轻轻叹气"}]}'),
        ("renpy_v1", "台词方括号里的 act", 'Ruri [act="轻轻叹气"] "台词"'),
    ],
)
def test_the_block_speaks_the_reply_format(output_format: str, act_rule: str, example: str) -> None:
    request = _request(PAST, **{CHAT_OUTPUT_FORMAT: "xml_v1"})
    _provider(output_format=output_format).before_chat(request)

    block = request.messages[-1]["content"]
    assert act_rule in block and block.endswith(example)
    assert "<say" not in block
    assert request.messages[1]["content"].startswith('<say char="Ruri" act="轻轻叹气">')  # read as it was written


def test_the_block_is_added_once_however_many_rounds_the_turn_takes() -> None:
    provider, request = _provider(), _request()
    provider.before_chat(request)
    provider.before_chat(request)

    blocks = [m["content"] for m in request.messages if m["role"] == "system"]
    assert len(blocks) == 1
    assert blocks[0].startswith("[Shinsekai:stage_notes]")
    assert blocks[0].endswith('示例：<say char="Ruri" act="轻轻叹气">台词</say>')
    assert 'sprite="-1"' not in blocks[0]
    assert "（轻轻叹气" not in request.messages[1]["content"]


@pytest.mark.parametrize("options", [{"director": False}, {"media": "semantic"}])
def test_without_a_director_to_read_them_nothing_changes(options) -> None:
    request = _request()
    _provider(**options).before_chat(request)
    assert [m["content"] for m in request.messages] == ["嗨", PAST]


@pytest.mark.parametrize(
    ("mode", "block", "restaged"),
    [
        (DirectorMode(enabled=True, directed_lines=True, prompt_directed=False), True, True),
        (DirectorMode(enabled=True, directed_lines=True, prompt_directed=True), False, True),
        (DirectorMode(enabled=True), False, False),
    ],
)
def test_the_session_mode_decides_the_block_and_the_restaging_not_the_switch_as_it_is(
    mode: DirectorMode, block: bool, restaged: bool
) -> None:
    # The switch is now off; the session started with the director (or a prompt written for it).
    request = _request()
    _provider(director=False, mode=mode).before_chat(request)

    blocks = [m for m in request.messages if m["role"] == "system"]
    assert len(blocks) == (1 if block else 0)  # a prompt that says it itself needs no block
    assert ("（轻轻叹气" not in request.messages[1]["content"]) is restaged


def test_without_a_voice_the_director_still_reads_the_notes() -> None:
    # It picks the expression and motion of lines that are not voiced, too.
    request = _request()
    _provider(adapter=None).before_chat(request)
    assert request.messages[-1]["content"].startswith("[Shinsekai:stage_notes]")
    assert "（轻轻叹气" not in request.messages[1]["content"]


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


def test_while_the_director_picks_only_the_player_is_listed_with_numbers(tmp_path) -> None:
    chars = []
    for name in ("Ruri", "Mio"):
        sprites = []
        for group in ("A", "B"):
            path = tmp_path / f"{name}{group}.png"
            path.write_bytes(b"x")
            sprites.append(Sprite(path=path, group=group))
        chars.append(
            Character(
                name=name, color="#8a7cf0", sprite_prefix=name.lower(), sprites=sprites,
                sprite_groups=["A", "B"], default_sprite_group="A",
            )
        )
    controller = OutfitRuntimeController()
    controller.initialize(
        SimpleNamespace(
            config=SimpleNamespace(characters=chars, system_config=SimpleNamespace(ui_language="zh_CN")),
            get_character_by_name=lambda name: next((c for c in chars if c.name == name), None),
        ),
        character_names=["Ruri", "Mio"], output_format="xml_v1",
    )
    controller.director_picks_expressions = lambda: True

    nobody = controller.format_before_chat_message()
    assert "可用 sprite" not in nobody and "立绘选择规则" not in nobody
    assert '<say char="Ruri" outfit="B">' in nobody  # the example asks for no number either
    controller.player_name = "Mio"
    player = controller.format_before_chat_message()
    assert player.count("可用 sprite") == 1
    assert player.endswith("- Mio：当前服装分组「A」（未锁定；可用分组：A / B）\n  当前「A」分组可用 sprite 编号：1: 默认")
    assert "立绘选择规则" in player
