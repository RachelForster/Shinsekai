"""A new character may have the name that the built-in persona merely shows."""

from __future__ import annotations

from types import SimpleNamespace

from application.characters.management import CharacterOperation, CharacterRequest, CharacterUseCase
from application.runtime.stores import build_app_stores
from config.config_manager import ConfigManager
from config.models import SELF_PERSONA_ID, SELF_PERSONA_NAME, Character


def test_it_is_saved_beside_the_persona_and_not_over_it(tmp_path) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        template_dir_path=str(tmp_path / "templates"),
        stores=stores,
        character_manager=None,
        background_manager=None,
        config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=[], background_list=[]),
            refresh_characters=lambda: None,
            reload=lambda: None,
            get_character_by_name=stores.characters.get_by_name,
        ),
    )
    use_case = CharacterUseCase(state, file_access_roots=[tmp_path])

    def save(original_name: str | None, **character) -> None:
        use_case.execute(
            CharacterRequest(CharacterOperation.SAVE, {"originalName": original_name, "character": character})
        )

    try:
        save(
            SELF_PERSONA_NAME,
            id=SELF_PERSONA_ID, name=SELF_PERSONA_NAME, display_name="星然", character_setting="about me",
        )
        save(None, name="星然", sprite_prefix="xingran", character_setting="someone else")

        persona = stores.characters.get(SELF_PERSONA_ID)
        assert (persona.name, persona.display_name, persona.character_setting) == (
            SELF_PERSONA_NAME, "星然", "about me",
        )
        other = stores.characters.get_by_name("星然")
        assert other.id != SELF_PERSONA_ID and other.character_setting == "someone else"
    finally:
        stores.close()


def test_the_in_memory_config_does_not_take_a_display_name_for_a_name() -> None:
    persona = Character(
        id=SELF_PERSONA_ID, name=SELF_PERSONA_NAME, display_name="星然", color="#123456", sprite_prefix=SELF_PERSONA_ID
    )
    manager = SimpleNamespace(config=SimpleNamespace(characters=[persona]), get_self_persona=lambda: persona)

    assert ConfigManager.get_character_by_name(manager, "星然") is None  # ConfigManager is shared.
    assert ConfigManager.get_character_by_name(manager, SELF_PERSONA_NAME) is persona
