"""Unit tests for first-run seeding of Hoshina & Starlight Observatory starter presets."""

from __future__ import annotations

from pathlib import Path

import pytest

from application.characters.validation import validate_character_payload
from application.characters.voice.pipeline.wav_acoustics import analyze_wav_acoustics
from application.runtime.seed_starter_preset import (
    STARTER_BACKGROUND_ID,
    STARTER_BG_FILENAME,
    STARTER_CHARACTER_ID,
    STARTER_REF_AUDIO_FILENAME,
    STARTER_REF_AUDIO_PROMPT_LANG,
    STARTER_REF_AUDIO_PROMPT_TEXT,
    STARTER_SPRITE_FILENAMES,
    seed_starter_presets_once,
)
from application.runtime.stores import build_app_stores
from config.models import Background, Character, SELF_PERSONA_ID, Sprite, is_self_persona


def _populate_starter_assets(asset_root: Path) -> Path:
    starter_dir = asset_root / "assets" / "starter" / "hoshina"
    starter_dir.mkdir(parents=True, exist_ok=True)
    for filename in STARTER_SPRITE_FILENAMES:
        (starter_dir / filename).write_bytes(f"sprite:{filename}".encode("utf-8"))
    (starter_dir / STARTER_BG_FILENAME).write_bytes(b"bg:observatory")
    (starter_dir / STARTER_REF_AUDIO_FILENAME).write_bytes(b"wav:hoshina_ref")
    return asset_root


@pytest.mark.parametrize(
    ("locale", "expected_char_name", "expected_bg_name"),
    [
        ("zh_CN", "星奈", "星海观测台"),
        ("en", "Hoshina", "Starlight Observatory"),
        ("ja", "星奈", "星海観測台"),
    ],
)
def test_seed_starter_presets_seeds_empty_catalog_and_never_revives_deleted_items(
    tmp_path: Path,
    locale: str,
    expected_char_name: str,
    expected_bg_name: str,
) -> None:
    asset_root = _populate_starter_assets(tmp_path / "bundled")
    project_root = tmp_path / "project"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        result = seed_starter_presets_once(
            stores,
            source_roots=(asset_root,),
            ui_language=locale,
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
        assert starter_char.name == expected_char_name
        assert len(starter_char.sprites) == len(STARTER_SPRITE_FILENAMES)
        for filename in STARTER_SPRITE_FILENAMES:
            dst = stores.layout.media_dir("sprite", "starter_hoshina") / filename
            assert dst.is_file()
            assert dst.read_bytes() == f"sprite:{filename}".encode("utf-8")

        ref_dst = stores.layout.media_dir("speech", "starter_hoshina") / STARTER_REF_AUDIO_FILENAME
        assert ref_dst.is_file()
        assert ref_dst.read_bytes() == b"wav:hoshina_ref"
        assert starter_char.refer_audio_path == ref_dst.resolve().as_posix()
        assert starter_char.prompt_text == STARTER_REF_AUDIO_PROMPT_TEXT
        assert starter_char.prompt_lang == STARTER_REF_AUDIO_PROMPT_LANG

        bgs = stores.backgrounds.list_all()
        assert len(bgs) == 1
        assert bgs[0].id == STARTER_BACKGROUND_ID
        assert bgs[0].name == expected_bg_name
        bg_dst = (
            stores.layout.media_dir("backgrounds", "starter_observatory")
            / STARTER_BG_FILENAME
        )
        assert bg_dst.is_file()
        assert bg_dst.read_bytes() == b"bg:observatory"

        # Simulate user deleting both seeded items; rerun must NOT revive them
        stores.characters.delete(STARTER_CHARACTER_ID)
        stores.backgrounds.delete(STARTER_BACKGROUND_ID)

        second = seed_starter_presets_once(
            stores,
            source_roots=(asset_root,),
            ui_language=locale,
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
    asset_root = _populate_starter_assets(tmp_path / "bundled")
    project_root = tmp_path / "project"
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
            source_roots=(asset_root,),
            ui_language="zh_CN",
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
        seeded_char = stores.characters.get(STARTER_CHARACTER_ID)
        assert seeded_char is not None
        assert len(seeded_char.sprites) == len(STARTER_SPRITE_FILENAMES)
        assert seeded_char.prompt_lang == STARTER_REF_AUDIO_PROMPT_LANG

        # Deleting seeded starter items must leave custom items intact and never revive starters
        stores.characters.delete(STARTER_CHARACTER_ID)
        stores.backgrounds.delete(STARTER_BACKGROUND_ID)
        second = seed_starter_presets_once(
            stores,
            source_roots=(asset_root,),
            ui_language="zh_CN",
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
    asset_root = _populate_starter_assets(tmp_path / "bundled")
    project_root_partial = tmp_path / "project_partial"
    stores_partial = build_app_stores(project_root_partial, bind_globals=False)
    try:
        user_hoshina = Character(
            id="user_hoshina_id",
            name="hoshina",  # case-insensitive name collision in en locale
            color="#112233",
            sprite_prefix="user_hoshina_custom",
            sprites=[Sprite(path="data/sprite/user_hoshina_custom/01.png")],
        )
        stores_partial.characters.put(user_hoshina.id, user_hoshina)

        partial_result = seed_starter_presets_once(
            stores_partial,
            source_roots=(asset_root,),
            ui_language="en",
        )
        assert partial_result.seeded is True
        assert partial_result.reason == "seeded"
        assert partial_result.character_id == ""
        assert partial_result.background_id == STARTER_BACKGROUND_ID
        assert stores_partial.ui_state.get().starter_preset_seeded is True
        kept_char = stores_partial.characters.get("user_hoshina_id")
        assert kept_char is not None and kept_char.color == "#112233"
        assert stores_partial.characters.get(STARTER_CHARACTER_ID) is None
        seeded_bg = stores_partial.backgrounds.get(STARTER_BACKGROUND_ID)
        assert seeded_bg is not None and seeded_bg.name == "Starlight Observatory"
    finally:
        stores_partial.hub.close_all()

    project_root_both = tmp_path / "project_both"
    stores_both = build_app_stores(project_root_both, bind_globals=False)
    try:
        stores_both.characters.put(
            "custom_zh_char",
            Character(
                id="custom_zh_char",
                name="星奈",
                color="#445566",
                sprite_prefix="custom_zh_prefix",
                sprites=[Sprite(path="data/sprite/custom_zh_prefix/01.png")],
            ),
        )
        stores_both.backgrounds.put(
            "custom_zh_bg",
            Background(
                id="custom_zh_bg",
                name="星海观测台",
                sprite_prefix="custom_zh_bg_prefix",
                sprites=[Sprite(path="data/backgrounds/custom_zh_bg_prefix/01.png")],
            ),
        )
        both_result = seed_starter_presets_once(
            stores_both,
            source_roots=(asset_root,),
            ui_language="zh_CN",
        )
        assert both_result.seeded is False
        assert both_result.reason == "already_present"
        assert stores_both.ui_state.get().starter_preset_seeded is True
        kept = stores_both.characters.get("custom_zh_char")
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
            ui_language="zh_CN",
        )
        assert result.seeded is False
        assert result.reason == "assets_missing"
        assert stores.ui_state.get().starter_preset_seeded is False
        assert [c for c in stores.characters.list_all() if not is_self_persona(c)] == []
        assert list(stores.backgrounds.list_all()) == []
    finally:
        stores.hub.close_all()


def test_bundled_starter_hoshina_ref_audio_passes_validation_and_acoustics(
    tmp_path: Path,
) -> None:
    repo_root = Path(__file__).resolve().parents[4]
    bundled_ref = (
        repo_root / "assets" / "starter" / "hoshina" / STARTER_REF_AUDIO_FILENAME
    )
    assert bundled_ref.is_file()

    acoustics = analyze_wav_acoustics(bundled_ref)
    assert acoustics is not None
    assert acoustics.sample_rate == 32000
    assert 3.0 <= acoustics.duration_seconds <= 10.0
    assert acoustics.clip_ratio == 0.0
    assert acoustics.edge_rms_dbfs < -50.0

    project_root = tmp_path / "project_real"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        result = seed_starter_presets_once(
            stores,
            source_roots=(repo_root,),
            ui_language="zh_CN",
        )
        assert result.seeded is True
        seeded = stores.characters.get(STARTER_CHARACTER_ID)
        assert seeded is not None
        assert seeded.prompt_text == STARTER_REF_AUDIO_PROMPT_TEXT
        assert seeded.prompt_lang == STARTER_REF_AUDIO_PROMPT_LANG
        validate_character_payload(seeded.model_dump())
    finally:
        stores.hub.close_all()
