"""One decision per session of what the reply writes and what the stage director picks."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.llm.formats import JsonDialogFormat
from ai.llm.template.dialog import DialogTemplateContext, DialogTemplateSection
from ai.llm.template.dialog.directed_lines import template_writes_directed_lines
from ai.llm.template.integrations.localization import translate_template
from application.chat.dialog_media.direct_line import LineDirector
from application.chat.dialog_media.director_mode import DirectorMode, decide_director_mode
from application.chat.dialog_media.stage_director import (
    director_reads_notes,
    session_director_enabled,
)
from application.chat.director_prompt_mode import system_prompt_mode_stale
from config.models import ApiConfig, Character, Sprite
from core.messaging.formats import writes_directed_lines
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

LOCALES = ("zh_CN", "en", "ja")


def _config(director: bool) -> SimpleNamespace:
    return SimpleNamespace(config=SimpleNamespace(api_config=ApiConfig(stage_director_enabled=director)))


def _cast() -> tuple[Character, Character]:
    ruri = Character(
        name="Ruri", color="#fff", sprite_prefix="ruri",
        sprites=[Sprite(path=f"r{i}.png") for i in range(2)]
        + [Sprite(path="r2.png", voice_path="hi.wav", voice_type="preset", voice_text="早上好")],
        emotion_tags="开心\n难过\n挥手",
    )
    mio = Character(name="Mio", color="#000", sprite_prefix="mio", sprites=[Sprite(path="m0.png")], emotion_tags="平静")
    return ruri, mio


def _prompt(locale: str = "zh_CN", *, directed: bool, output_format: str = "xml_v1", player: bool = False) -> str:
    ruri, mio = _cast()
    return DialogTemplateSection().render(
        DialogTemplateContext(
            characters=(("Ruri", ruri), ("Mio", mio)),
            translate=lambda key, **kw: translate_template(key, locale=locale, **kw),
            target_voice_name="", json_reminder="", locale=locale,
            player_name="Mio" if player else "", player_character=mio if player else None,
            output_format_id=output_format, directed_lines=directed,
        )
    )


@pytest.mark.parametrize(
    ("director", "output_format", "media", "expected"),
    [
        (True, "xml_v1", "indexed", True),
        (False, "xml_v1", "indexed", False),
        (True, "xml_v1", "semantic", False),
        (True, "json_v1", "indexed", True),
        (True, "renpy_v1", "indexed", True),
        (True, "no_such_format", "indexed", True),  # read as the default format, JSON
    ],
)
def test_replies_leave_expressions_to_the_director_only_where_the_format_can(
    director: bool, output_format: str, media: str, expected: bool
) -> None:
    assert (
        writes_directed_lines(director_enabled=director, output_format=output_format, media_selection_mode=media)
        is expected
    )


@pytest.mark.parametrize("locale", LOCALES)
def test_a_director_mode_prompt_is_recognised_in_every_language(locale: str) -> None:
    assert template_writes_directed_lines(_prompt(locale, directed=True))
    assert not template_writes_directed_lines(_prompt(locale, directed=False))
    assert not template_writes_directed_lines("")


def test_the_director_mode_prompt_lists_only_the_player_s_sprites_and_fixed_recordings() -> None:
    reply = _prompt(directed=False, player=True)
    directed = _prompt(directed=True, player=True)

    assert "开心" in reply and 'motion="' in reply
    assert "开心" not in directed and 'motion="' not in directed
    assert '03:挥手 "早上好"' in directed  # a recording can only be played by naming it
    assert "Mio有1张立绘" in directed  # the player still picks their own portrait
    assert "主控「Mio」不受此限" in directed
    assert "act 备注" in directed


def test_without_a_player_there_is_no_player_rule_and_without_recordings_no_sprite_list() -> None:
    directed = _prompt(directed=True)
    assert "主控" not in directed
    ruri, mio = _cast()
    for sprite in ruri.sprites:
        sprite.voice_type = None
    alone = DialogTemplateSection().render(
        DialogTemplateContext(
            characters=(("Ruri", ruri), ("Mio", mio)),
            translate=lambda key, **kw: translate_template(key, locale="zh_CN", **kw),
            target_voice_name="", json_reminder="", locale="zh_CN", output_format_id="xml_v1", directed_lines=True,
        )
    )
    assert translate_template("sprites_header", locale="zh_CN").strip() not in alone


def test_a_format_that_cannot_write_it_keeps_its_prompt_whatever_it_is_told(monkeypatch) -> None:
    monkeypatch.setattr(JsonDialogFormat, "writes_directed_lines", False)
    assert _prompt(directed=True, output_format="json_v1") == _prompt(directed=False, output_format="json_v1")
    assert not writes_directed_lines(director_enabled=True, output_format="json_v1", media_selection_mode="indexed")


@pytest.mark.parametrize(
    ("switch", "prompt_directed", "expected"),
    [
        (True, True, DirectorMode(enabled=True, directed_lines=True, prompt_directed=True)),
        (True, False, DirectorMode(enabled=True, directed_lines=True, prompt_directed=False)),
        # A prompt edited by hand for the director keeps the director on for its session.
        (False, True, DirectorMode(enabled=True, directed_lines=True, prompt_directed=True)),
        (False, False, DirectorMode()),
    ],
)
def test_the_session_mode_follows_the_switch_and_the_prompt_it_starts_with(
    switch: bool, prompt_directed: bool, expected: DirectorMode
) -> None:
    mode = decide_director_mode(
        _config(switch), _prompt(directed=prompt_directed), output_format="xml_v1", media_selection_mode="indexed"
    )
    assert mode == expected
    assert mode.needs_prompt_block is (switch and not prompt_directed)


def test_a_saved_prompt_for_the_other_mode_is_stale_and_an_empty_one_is_not() -> None:
    directed, reply = _prompt(directed=True), _prompt(directed=False)
    kwargs = {"output_format": "xml_v1", "media_selection_mode": "indexed"}
    assert system_prompt_mode_stale(_config(True), reply, **kwargs)
    assert system_prompt_mode_stale(_config(False), directed, **kwargs)
    assert not system_prompt_mode_stale(_config(True), directed, **kwargs)
    assert not system_prompt_mode_stale(_config(False), reply, **kwargs)
    assert not system_prompt_mode_stale(_config(True), "", **kwargs)
    assert not system_prompt_mode_stale(_config(True), reply, output_format="xml_v1", media_selection_mode="semantic")


def test_the_switch_as_the_session_started_wins_over_the_switch_as_it_is() -> None:
    on_now = SimpleNamespace(config=_config(True), director_mode=DirectorMode())
    off_now = SimpleNamespace(config=_config(False), director_mode=DirectorMode(enabled=True, directed_lines=True))
    undecided = SimpleNamespace(config=_config(True))

    assert session_director_enabled(on_now) is False
    assert session_director_enabled(off_now) is True
    assert session_director_enabled(undecided) is True


class _Cues:
    def __init__(self) -> None:
        self.asked: list[str] = []

    def apply(self, _runtime, message, **_kwargs):
        self.asked.append(message.text)
        return message


@pytest.mark.parametrize("enabled", [True, False])
def test_a_line_without_a_voice_goes_to_the_director_while_it_is_on(enabled: bool) -> None:
    cues = _Cues()
    runtime = SimpleNamespace(
        config=_config(not enabled), tts_manager=None, director_mode=DirectorMode(enabled=enabled)
    )
    LineDirector(cues, inputs=(), performance_sink=lambda *_args: None).direct(
        runtime, LLMDialogMessage(name="Ruri", text="（叹气）好吧。"), character_name="Ruri"
    )

    assert cues.asked == (["（叹气）好吧。"] if enabled else [])
    assert director_reads_notes(None, None, enabled=enabled) is enabled


def test_a_saved_conversation_is_checked_with_its_own_prompt_format_and_media_mode() -> None:
    from application.chat.regenerate_launch_system import launch_system_mode_stale

    state = SimpleNamespace(config_manager=_config(True))
    launch = {"system": _prompt(directed=False), "outputFormat": "xml_v1", "mediaSelectionMode": "indexed"}

    assert launch_system_mode_stale(state, launch)
    assert launch_system_mode_stale(state, {**launch, "outputFormat": "renpy_v1"})
    assert not launch_system_mode_stale(state, {**launch, "mediaSelectionMode": "semantic"})
    assert launch_system_mode_stale(state, {"editorSession": {"system": launch["system"], "outputFormat": "xml_v1"}})
    assert not launch_system_mode_stale(state, None)
