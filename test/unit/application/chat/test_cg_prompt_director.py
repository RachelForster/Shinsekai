"""What the CG prompt director reads about the cast: settings and the outfit worn now."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.llm.template.session.cg_prompt import CgCastEntry
from application.chat.dialog_media.cg_prompt_director import MAX_CAST, MAX_SETTING_CHARS, read_cg_cast
from config.models import Character
from config.models.common import DEFAULT_SPRITE_GROUP

pytestmark = pytest.mark.unit


def _character(name: str, *, groups: tuple[str, ...] = (), brief: str = "", setting: str = "") -> Character:
    sprites = [{"path": f"{group or 'base'}.png", "group": group or None} for group in groups or ("",)]
    return Character(
        name=name,
        color="#fff",
        sprite_prefix=name,
        sprites=sprites,
        sprite_groups=[group for group in groups if group],
        character_brief=brief,
        character_setting=setting,
    )


def _runtime(characters: dict[str, Character], names: tuple[str, ...], active: dict[str, str]) -> SimpleNamespace:
    return SimpleNamespace(
        config=SimpleNamespace(get_character_by_name=characters.get),
        outfit_controller=SimpleNamespace(
            character_names=names, active_group_for=lambda character: active.get(character.name)
        ),
    )


def test_the_cast_carries_brief_and_setting_and_the_outfit_only_when_there_is_a_choice() -> None:
    characters = {
        "Ruri": _character("Ruri", groups=("casual", "yukata"), brief="Shy librarian.", setting="Silver hair."),
        "Mika": _character("Mika", setting="Short black hair."),
        "Sora": _character("Sora", groups=(DEFAULT_SPRITE_GROUP, "uniform"), setting="Tall."),
    }
    runtime = _runtime(characters, ("Ruri", "Ghost", "Mika", "Sora"), {"Ruri": "yukata", "Sora": DEFAULT_SPRITE_GROUP})

    assert read_cg_cast(runtime) == (
        CgCastEntry(name="Ruri", setting="Shy librarian.\nSilver hair.", outfit="yukata"),
        CgCastEntry(name="Mika", setting="Short black hair."),
        CgCastEntry(name="Sora", setting="Tall."),
    )


def test_long_settings_are_clipped_and_the_cast_is_capped() -> None:
    names = tuple(f"C{index}" for index in range(MAX_CAST + 2))
    characters = {name: _character(name, setting="x" * (MAX_SETTING_CHARS * 2)) for name in names}

    cast = read_cg_cast(_runtime(characters, names, {}))

    assert [entry.name for entry in cast] == list(names[:MAX_CAST])
    assert all(len(entry.setting) == MAX_SETTING_CHARS and entry.setting.endswith("…") for entry in cast)


def test_without_an_outfit_controller_or_config_there_is_no_cast() -> None:
    assert read_cg_cast(SimpleNamespace(config=SimpleNamespace(get_character_by_name=lambda _name: None))) == ()
    assert read_cg_cast(SimpleNamespace()) == ()
