"""The whole request to the main model, per session mode and reply format: one consistent contract.

Reply mode asks for sprite numbers and never mentions act notes. Director mode asks for lines and
act notes only (the player keeps its sprite), exactly once: in the system prompt written for it, or
in the per-turn block when the prompt was edited by hand. Past replies are shown the way the model
should write now, the outfit example asks for no number, and what the model is told to write passes
the session's validation.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from ai.llm.template.dialog import DialogTemplateContext, DialogTemplateSection
from ai.llm.template.integrations.localization import translate_template
from application.chat.capabilities.contracts import StartupCapabilityContext
from application.chat.capabilities.stage_notes import StageNotesSessionCapability
from application.chat.dialog_formats import resolve_outfit_format_hint
from application.chat.dialog_media.director_mode import DirectorMode
from application.chat.runtime.provider_factories import _leaves_expressions_to_director
from config.models import ApiConfig, Character, Sprite
from core.messaging.dialog_output import characters_need_no_media, has_valid_dialog_output
from core.messaging.formats import resolve_dialog_format
from sdk.hooks import BeforeChatContext

pytestmark = pytest.mark.unit

FORMATS = ("xml_v1", "json_v1", "renpy_v1")
MODES = {
    "reply": DirectorMode(enabled=False),
    "directed": DirectorMode(enabled=True, directed_lines=True, prompt_directed=True),
    "edited": DirectorMode(enabled=True, directed_lines=True, prompt_directed=False),
}
ACT_RULES = {"xml_v1": "xml_r_act", "json_v1": "json_r_act", "renpy_v1": "renpy_r_act"}
PAST = {
    "xml_v1": '<say char="Ruri" sprite="01" motion="nod">（轻轻叹气）好吧。</say>\n<say char="Mio" sprite="01">嗯。</say>',
    "json_v1": json.dumps(
        {
            "dialog": [
                {"character_name": "Ruri", "sprite": "01", "motion": "nod", "speech": "（轻轻叹气）好吧。"},
                {"character_name": "Mio", "sprite": "01", "speech": "嗯。"},
            ]
        },
        ensure_ascii=False,
    ),
    "renpy_v1": 'Ruri [sprite="01", motion="nod"] "（轻轻叹气）好吧。"\nMio [sprite="01"] "嗯。"',
}


def _tr(key: str, **params: str) -> str:
    return translate_template(key, locale="zh_CN", **params)


def _system(output_format: str, *, directed: bool) -> str:
    ruri = Character(
        name="Ruri", color="#fff", sprite_prefix="ruri",
        sprites=[Sprite(path="r0.png"), Sprite(path="r1.png")], emotion_tags="开心\n难过",
    )
    mio = Character(name="Mio", color="#000", sprite_prefix="mio", sprites=[Sprite(path="m0.png")], emotion_tags="平静")
    return DialogTemplateSection().render(
        DialogTemplateContext(
            characters=(("Ruri", ruri), ("Mio", mio)),
            translate=lambda key, **kw: translate_template(key, locale="zh_CN", **kw),
            target_voice_name="", json_reminder="", locale="zh_CN",
            player_name="Mio", player_character=mio,
            output_format_id=output_format, directed_lines=directed,
        )
    )


def _request(output_format: str, mode: DirectorMode) -> list[dict]:
    """The messages of one request, after the session's turn context ran on them."""
    args = SimpleNamespace(
        output_format=output_format, media_selection_mode="indexed", director_mode=mode, player_character="Mio"
    )
    capability = StageNotesSessionCapability()
    capability.on_llm_ready(
        StartupCapabilityContext(
            args=args,
            config=SimpleNamespace(
                config=SimpleNamespace(
                    api_config=ApiConfig(stage_director_enabled=mode.enabled),
                    system_config=SimpleNamespace(ui_language="zh_CN"),
                )
            ),
            llm_adapter=None, llm_manager=None, plugin_manager=None, hook_dispatcher=None,
            character_names=("Mio", "Ruri"), tts_manager=SimpleNamespace(tts_adapter=None),
        )
    )
    messages = [
        {"role": "system", "content": _system(output_format, directed=mode.prompt_directed)},
        {"role": "user", "content": "嗨"},
        {"role": "assistant", "content": PAST[output_format]},
        {"role": "user", "content": "然后呢"},
    ]
    context = BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=True)
    for provider in capability.turn_context_providers():
        provider.before_chat(context)
    return context.messages


def _blocks(messages: list[dict]) -> list[str]:
    return [m["content"] for m in messages[1:] if m["role"] == "system"]


@pytest.mark.parametrize("output_format", FORMATS)
@pytest.mark.parametrize("mode_name", list(MODES))
def test_the_request_says_one_thing_about_who_picks_the_expression(output_format: str, mode_name: str) -> None:
    mode = MODES[mode_name]
    messages = _request(output_format, mode)
    system, blocks = messages[0]["content"], _blocks(messages)
    told = "\n".join([system, *blocks])
    directed_rule, act_rule = _tr("r_directed_lines"), _tr(ACT_RULES[output_format])

    if mode_name == "reply":
        assert directed_rule not in told and act_rule not in told and not blocks
        assert "开心" in system  # her sprites are listed to choose from
        return
    assert told.count(directed_rule) == 1 and told.count(act_rule) == 1  # said once, in one place
    assert "主控「Mio」不受此限" in told
    if mode_name == "directed":
        assert not blocks and "开心" not in system
    else:
        assert len(blocks) == 1 and directed_rule not in system


@pytest.mark.parametrize("output_format", FORMATS)
@pytest.mark.parametrize("mode_name", list(MODES))
def test_past_replies_show_the_way_to_write_now_and_pass_the_session_s_validation(
    output_format: str, mode_name: str
) -> None:
    mode = MODES[mode_name]
    shown = _request(output_format, mode)[2]["content"]
    fmt = resolve_dialog_format(output_format)
    ruri, mio = fmt.parse_complete(shown)
    rule = characters_need_no_media if _leaves_expressions_to_director(SimpleNamespace(director_mode=mode)) else None

    assert has_valid_dialog_output(shown, format_id=output_format, speaker_requires_media=rule)
    assert str(mio.asset_id) == "01"  # the player's own pick stays
    if mode_name == "reply":
        assert shown == PAST[output_format] and rule is None
        return
    assert (str(ruri.asset_id), ruri.motion, ruri.stage_note, ruri.text) == ("-1", "", "轻轻叹气", "好吧。")
    assert 'sprite="01" motion' not in shown and '"motion"' not in shown


@pytest.mark.parametrize("output_format", FORMATS)
@pytest.mark.parametrize("mode_name", list(MODES))
def test_the_outfit_example_asks_for_a_number_only_in_reply_mode(output_format: str, mode_name: str) -> None:
    _rule, example = resolve_outfit_format_hint(
        output_format=output_format, locale="zh_CN", media_selection_mode="indexed", auto_switch_enabled=True,
        example_character="Ruri", example_target_group="睡裙", directed_lines=MODES[mode_name].directed_lines,
    )
    assert ("sprite" in example) is (mode_name == "reply")
    assert "睡裙" in example
