"""A line may name a character by its display name; the lookup still finds the character."""

from __future__ import annotations

from types import SimpleNamespace

from application.runtime.stores import build_app_stores
from config.config_manager import ConfigManager
from config.models import Character


def test_the_catalog_finds_a_character_by_its_display_name(tmp_path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        gemini = Character(name="Gemini", display_name="星然", color="#123456", sprite_prefix="gemini")
        stores.characters.put(gemini.id, gemini)

        assert stores.characters.get_by_name("星然").name == "Gemini"
        assert stores.characters.get_by_name("Gemini").name == "Gemini"  # The name still wins.
        twin = Character(name="Other", display_name="星然", color="#654321", sprite_prefix="other")
        stores.characters.put(twin.id, twin)
        assert stores.characters.get_by_name("星然") is None  # Two share it: no guess.
    finally:
        stores.close()


def test_the_in_memory_config_finds_a_character_by_its_display_name():
    gemini = Character(name="Gemini", display_name="星然", color="#123456", sprite_prefix="gemini")
    manager = SimpleNamespace(config=SimpleNamespace(characters=[gemini]), get_self_persona=lambda: None)

    assert ConfigManager.get_character_by_name(manager, "星然") is gemini  # ConfigManager is shared.
