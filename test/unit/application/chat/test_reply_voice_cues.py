"""Which voice cues the main reply is asked for, with the stage director on, off, or not reached."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.adapters.doubao_voice_tags import DOUBAO_VOICE_TAG_GROUPS
from application.chat.capabilities.tts_style import TtsStyleTurnContextProvider
from application.chat.dialog_media.reply_voice_cues import reply_voice_cue_guidance
from config.models import ApiConfig
from sdk.hooks import BeforeChatContext

pytestmark = pytest.mark.unit

FREE_WORDING = SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups={})
INSTRUCT = SimpleNamespace(supports_voice_instruction=True)


def _config(enabled: bool | None) -> Any:
    system = SimpleNamespace(ui_language="en")
    if enabled is None:  # no readable ApiConfig
        return SimpleNamespace(config=SimpleNamespace(system_config=system))
    return SimpleNamespace(config=SimpleNamespace(api_config=ApiConfig(stage_director_enabled=enabled), system_config=system))


def _main_prompt(adapter: Any, enabled: bool | None) -> str:
    provider = TtsStyleTurnContextProvider(
        config=_config(enabled), tts_adapter_getter=lambda: adapter, output_format_id="xml_v1"
    )
    context = BeforeChatContext(messages=[], tools=None, generation_kwargs={}, stream=False)
    provider.before_chat(context)
    return "\n".join(str(message["content"]) for message in context.messages)


def test_with_the_director_on_the_reply_is_not_asked_for_the_cue_the_director_writes() -> None:
    doubao_inline = SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups=DOUBAO_VOICE_TAG_GROUPS)

    assert _main_prompt(INSTRUCT, True) == ""
    assert _main_prompt(doubao_inline, True) == ""
    # Free-wording tags are not something the director writes: the reply keeps them.
    assert "[soft whisper]" in _main_prompt(FREE_WORDING, True)


@pytest.mark.parametrize("enabled", [False, None])
def test_with_the_director_off_the_reply_writes_its_cues_as_before(enabled: bool | None) -> None:
    doubao_inline = SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups=DOUBAO_VOICE_TAG_GROUPS)

    assert 'voice_instruct="..."' in _main_prompt(INSTRUCT, enabled)
    assert "[sighs]" in _main_prompt(doubao_inline, enabled)
    assert _main_prompt(DoubaoTtsAdapter(api_key="k"), enabled) == ""


@pytest.mark.parametrize(
    ("style", "expected", "absent"),
    [("inline_tags", "[sighs]", 'voice_instruct="..."'), ("voice_instruction", 'voice_instruct="..."', "[sighs]")],
)
def test_lines_that_never_reach_the_director_get_every_cue_from_the_reply(style: str, expected: str, absent: str) -> None:
    two_step = DoubaoTtsAdapter(api_key="k", emotion_cue_style=style)

    assert reply_voice_cue_guidance(two_step, config=_config(True), output_format_id="xml_v1") == ""
    guidance = reply_voice_cue_guidance(two_step, config=_config(True), output_format_id="xml_v1", directed=False)

    assert expected in guidance and absent not in guidance
    assert reply_voice_cue_guidance(None, config=_config(True), directed=False) == ""
