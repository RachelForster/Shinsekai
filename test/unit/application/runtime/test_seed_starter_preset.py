"""Unit tests for one-time starter .char / .bg package seeding."""

from __future__ import annotations

from pathlib import Path

import pytest

from application.characters.validation import validate_character_payload
from application.characters.voice.pipeline.wav_acoustics import analyze_wav_acoustics
from application.runtime.seed_starter_preset import (
    LEGACY_BACKGROUND_FILENAME,
    LEGACY_BACKGROUND_ID,
    LEGACY_BACKGROUND_NAME,
    STARTER_BACKGROUND_ID,
    STARTER_BACKGROUND_NAME,
    STARTER_BACKGROUND_PREFIX,
    STARTER_BG_PACKAGE_FILENAME,
    STARTER_CHARACTER_ID,
    STARTER_CHARACTER_NAME,
    STARTER_CHARACTER_PREFIX,
    STARTER_CHAR_PACKAGE_FILENAME,
    STARTER_REF_AUDIO_PROMPT_LANG,
    STARTER_REF_AUDIO_PROMPT_TEXT,
    seed_starter_presets_once,
)
from application.runtime.stores import build_app_stores
from config.models import Background, Character, SELF_PERSONA_ID, Sprite, is_self_persona
from core.media.asset_tags import tag_contents


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[4]


def _resolve_sprite_file(project_root: Path, raw_path: str) -> Path:
    candidate = Path(raw_path)
    return candidate if candidate.is_absolute() else project_root / candidate


def test_seed_starter_presets_imports_packages_on_empty_catalog_and_never_revives_deleted_items(
    tmp_path: Path,
) -> None:
    repo_root = _repo_root()
    package_dir = repo_root / "assets" / "starter" / "hoshina"
    assert (package_dir / STARTER_CHAR_PACKAGE_FILENAME).is_file()
    assert (package_dir / STARTER_BG_PACKAGE_FILENAME).is_file()

    project_root = tmp_path / "project"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        result = seed_starter_presets_once(
            stores,
            source_roots=(repo_root,),
            ui_language="en",
        )

        assert result.seeded is True
        assert result.reason == "seeded"
        assert result.character_id == STARTER_CHARACTER_ID
        assert result.background_id == STARTER_BACKGROUND_ID
        assert stores.ui_state.get().starter_preset_seeded is True

        chars = stores.characters.list_all()
        assert any(c.id == SELF_PERSONA_ID for c in chars)
        ai_chars = [c for c in chars if not is_self_persona(c)]
        assert len(ai_chars) == 1

        starter_char = ai_chars[0]
        assert starter_char.id == STARTER_CHARACTER_ID
        assert starter_char.name == STARTER_CHARACTER_NAME
        assert starter_char.sprite_prefix == STARTER_CHARACTER_PREFIX
        assert len(starter_char.sprites) == 10
        for sprite in starter_char.sprites:
            assert _resolve_sprite_file(project_root, sprite.path).is_file()

        assert starter_char.prompt_text == STARTER_REF_AUDIO_PROMPT_TEXT
        assert starter_char.prompt_lang == STARTER_REF_AUDIO_PROMPT_LANG
        ref_path = _resolve_sprite_file(project_root, starter_char.refer_audio_path or "")
        assert ref_path.is_file()
        acoustics = analyze_wav_acoustics(ref_path)
        assert acoustics is not None
        assert acoustics.sample_rate == 32000
        assert 3.0 <= acoustics.duration_seconds <= 10.0
        assert acoustics.clip_ratio == 0.0
        assert acoustics.edge_rms_dbfs < -50.0
        validate_character_payload(starter_char.model_dump())

        bgs = stores.backgrounds.list_all()
        assert len(bgs) == 1
        starter_bg = bgs[0]
        assert starter_bg.id == STARTER_BACKGROUND_ID
        assert starter_bg.name == STARTER_BACKGROUND_NAME
        assert starter_bg.sprite_prefix == STARTER_BACKGROUND_PREFIX
        assert len(starter_bg.sprites) == 9
        for sprite in starter_bg.sprites:
            assert _resolve_sprite_file(project_root, sprite.path).is_file()
        assert all(tag_contents(starter_bg.bg_tags, 9))

        # Deleting seeded items must persist deletion across restarts
        stores.characters.delete(STARTER_CHARACTER_ID)
        stores.backgrounds.delete(STARTER_BACKGROUND_ID)

        second = seed_starter_presets_once(
            stores,
            source_roots=(repo_root,),
        )
        assert second.seeded is False
        assert second.reason == "already_seeded"
        assert [c for c in stores.characters.list_all() if not is_self_persona(c)] == []
        assert list(stores.backgrounds.list_all()) == []
    finally:
        stores.hub.close_all()


def test_seed_starter_presets_seeds_once_for_existing_user_catalog_without_reviving_after_delete(
    tmp_path: Path,
) -> None:
    repo_root = _repo_root()
    project_root = tmp_path / "project_existing"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        custom = Character(
            id="existing_char",
            name="Existing",
            color="#aabbcc",
            sprite_prefix="existing",
            sprites=[Sprite(path="data/sprite/existing/01.png")],
        )
        stores.characters.put(custom.id, custom)
        stores.backgrounds.put(
            "bg_1",
            Background(
                id="bg_1",
                name="Room",
                sprite_prefix="room",
                sprites=[Sprite(path="data/backgrounds/room/bg.png")],
            ),
        )

        result = seed_starter_presets_once(
            stores,
            source_roots=(repo_root,),
        )
        assert result.seeded is True
        assert result.reason == "seeded"
        assert result.character_id == STARTER_CHARACTER_ID
        assert result.background_id == STARTER_BACKGROUND_ID
        assert stores.ui_state.get().starter_preset_seeded is True

        ai_ids = {c.id for c in stores.characters.list_all() if not is_self_persona(c)}
        assert ai_ids == {"existing_char", STARTER_CHARACTER_ID}
        bg_ids = {b.id for b in stores.backgrounds.list_all()}
        assert bg_ids == {"bg_1", STARTER_BACKGROUND_ID}

        stores.characters.delete(STARTER_CHARACTER_ID)
        stores.backgrounds.delete(STARTER_BACKGROUND_ID)
        second = seed_starter_presets_once(
            stores,
            source_roots=(repo_root,),
        )
        assert second.seeded is False
        assert second.reason == "already_seeded"
        assert [c.id for c in stores.characters.list_all() if not is_self_persona(c)] == [
            "existing_char"
        ]
        assert [b.id for b in stores.backgrounds.list_all()] == ["bg_1"]
    finally:
        stores.hub.close_all()


def test_seed_starter_presets_skips_colliding_names_or_prefixes_without_overwriting(
    tmp_path: Path,
) -> None:
    repo_root = _repo_root()
    project_partial = tmp_path / "project_partial"
    stores_partial = build_app_stores(project_partial, bind_globals=False)
    try:
        user_hoshina = Character(
            id="user_hoshina_id",
            name="hoshina",
            color="#112233",
            sprite_prefix="user_hoshina_custom",
            sprites=[Sprite(path="data/sprite/user_hoshina_custom/01.png")],
        )
        stores_partial.characters.put(user_hoshina.id, user_hoshina)

        partial_result = seed_starter_presets_once(
            stores_partial,
            source_roots=(repo_root,),
        )
        assert partial_result.seeded is True
        assert partial_result.reason == "seeded"
        assert partial_result.character_id == ""
        assert partial_result.background_id == STARTER_BACKGROUND_ID
        assert stores_partial.ui_state.get().starter_preset_seeded is True

        kept_char = stores_partial.characters.get("user_hoshina_id")
        assert kept_char is not None and kept_char.color == "#112233"
        assert stores_partial.characters.get(STARTER_CHARACTER_ID) is None
        assert len([c for c in stores_partial.characters.list_all() if not is_self_persona(c)]) == 1
        seeded_bg = stores_partial.backgrounds.get(STARTER_BACKGROUND_ID)
        assert seeded_bg is not None and len(seeded_bg.sprites) == 9
    finally:
        stores_partial.hub.close_all()

    project_both = tmp_path / "project_both"
    stores_both = build_app_stores(project_both, bind_globals=False)
    try:
        stores_both.characters.put(
            "custom_char",
            Character(
                id="custom_char",
                name=STARTER_CHARACTER_NAME,
                color="#445566",
                sprite_prefix="custom_prefix",
                sprites=[Sprite(path="data/sprite/custom_prefix/01.png")],
            ),
        )
        stores_both.backgrounds.put(
            "custom_bg",
            Background(
                id="custom_bg",
                name=STARTER_BACKGROUND_NAME,
                sprite_prefix="custom_bg_prefix",
                sprites=[Sprite(path="data/backgrounds/custom_bg_prefix/01.png")],
            ),
        )
        both_result = seed_starter_presets_once(
            stores_both,
            source_roots=(repo_root,),
        )
        assert both_result.seeded is False
        assert both_result.reason == "already_present"
        assert stores_both.ui_state.get().starter_preset_seeded is True
        kept = stores_both.characters.get("custom_char")
        assert kept is not None and kept.color == "#445566"
    finally:
        stores_both.hub.close_all()


def test_seed_starter_presets_returns_assets_missing_without_partial_writes(
    tmp_path: Path,
) -> None:
    empty_asset_root = tmp_path / "empty_assets"
    empty_asset_root.mkdir(parents=True, exist_ok=True)
    project_root = tmp_path / "project_missing"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        result = seed_starter_presets_once(
            stores,
            source_roots=(empty_asset_root,),
        )
        assert result.seeded is False
        assert result.reason == "assets_missing"
        assert stores.ui_state.get().starter_preset_seeded is False
        assert [c for c in stores.characters.list_all() if not is_self_persona(c)] == []
        assert list(stores.backgrounds.list_all()) == []
    finally:
        stores.hub.close_all()


def _install_with_legacy_background(stores, **overrides) -> Path:
    """Recreate an install that was seeded before the scene group existed."""
    legacy_dir = stores.layout.media_dir("backgrounds") / LEGACY_BACKGROUND_ID
    legacy_dir.mkdir(parents=True)
    picture = legacy_dir / LEGACY_BACKGROUND_FILENAME
    picture.write_bytes(b"webp")
    values = {
        "id": LEGACY_BACKGROUND_ID,
        "name": LEGACY_BACKGROUND_NAME,
        "sprite_prefix": LEGACY_BACKGROUND_ID,
        "sprites": [Sprite(path=picture.as_posix())],
        "bg_tags": "Scene 1: observatory\n",
    } | overrides
    stores.backgrounds.put(LEGACY_BACKGROUND_ID, Background(**values))
    stores.ui_state.update(
        lambda state: state.model_copy(
            update={
                "starter_preset_seeded": True,
                "template_last_launch": {"version": 1, "background": values["name"]},
            }
        )
    )
    return picture


@pytest.mark.parametrize(
    ("language", "name"),
    [("zh_CN", "默认背景"), ("en", STARTER_BACKGROUND_NAME), ("ja", "デフォルト背景")],
)
def test_seed_replaces_the_untouched_legacy_background_once(
    tmp_path: Path, language: str, name: str
) -> None:
    repo_root = _repo_root()
    stores = build_app_stores(tmp_path / "project", bind_globals=False)
    try:
        picture = _install_with_legacy_background(stores)

        result = seed_starter_presets_once(
            stores, source_roots=(repo_root,), ui_language=language
        )

        assert result.seeded is True
        assert result.character_id == ""
        assert [c for c in stores.characters.list_all() if not is_self_persona(c)] == []
        (background,) = stores.backgrounds.list_all()
        assert (background.id, background.name) == (STARTER_BACKGROUND_ID, name)
        tags = tag_contents(background.bg_tags, len(background.sprites))
        assert len(set(tags)) == 9 and all(tags)
        assert not picture.parent.exists()
        assert stores.ui_state.get().template_last_launch["background"] == name

        stores.backgrounds.delete(STARTER_BACKGROUND_ID)
        assert seed_starter_presets_once(stores, source_roots=(repo_root,)).seeded is False
        assert list(stores.backgrounds.list_all()) == []
    finally:
        stores.hub.close_all()


@pytest.mark.parametrize(
    "overrides",
    [{"name": "My Observatory"}, {"bgm_list": ["data/bgm/starter_observatory/night.mp3"]}],
)
def test_seed_keeps_a_legacy_background_the_user_changed(
    tmp_path: Path, overrides: dict[str, object]
) -> None:
    stores = build_app_stores(tmp_path / "project", bind_globals=False)
    try:
        picture = _install_with_legacy_background(stores, **overrides)

        seed_starter_presets_once(stores, source_roots=(_repo_root(),), ui_language="en")

        assert {bg.id for bg in stores.backgrounds.list_all()} == {
            LEGACY_BACKGROUND_ID,
            STARTER_BACKGROUND_ID,
        }
        assert picture.is_file()
        kept_name = overrides.get("name", LEGACY_BACKGROUND_NAME)
        assert stores.ui_state.get().template_last_launch["background"] == kept_name
    finally:
        stores.hub.close_all()
