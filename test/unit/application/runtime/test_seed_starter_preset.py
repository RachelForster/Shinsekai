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
    seed_starter_presets_if_empty,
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
        result = seed_starter_presets_if_empty(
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

        second = seed_starter_presets_if_empty(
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


def test_seed_starter_presets_skips_preexisting_catalog_and_marks_seeded(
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

        result = seed_starter_presets_if_empty(
            stores,
            source_roots=(asset_root,),
            ui_language="en",
        )
        assert result.seeded is False
        assert result.reason == "existing_catalog"
        assert stores.ui_state.get().starter_preset_seeded is True
        assert [c.id for c in stores.characters.list_all() if not is_self_persona(c)] == [
            "existing_char"
        ]

        # Even if only a background exists, skip without adding starter items
        project_root_bg = tmp_path / "project_bg"
        stores_bg = build_app_stores(project_root_bg, bind_globals=False)
        try:
            stores_bg.backgrounds.put(
                "bg_1",
                Background(
                    id="bg_1",
                    name="Room",
                    sprite_prefix="room",
                    sprites=[Sprite(path="data/backgrounds/room/bg.png")],
                ),
            )
            bg_result = seed_starter_presets_if_empty(
                stores_bg,
                source_roots=(asset_root,),
                ui_language="en",
            )
            assert bg_result.seeded is False
            assert bg_result.reason == "existing_catalog"
            assert stores_bg.ui_state.get().starter_preset_seeded is True
        finally:
            stores_bg.hub.close_all()
    finally:
        stores.hub.close_all()


def test_seed_starter_presets_returns_assets_missing_without_partial_writes(
    tmp_path: Path,
) -> None:
    empty_asset_root = tmp_path / "empty_assets"
    empty_asset_root.mkdir(parents=True, exist_ok=True)
    project_root = tmp_path / "project_missing"
    stores = build_app_stores(project_root, bind_globals=False)
    try:
        result = seed_starter_presets_if_empty(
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
        result = seed_starter_presets_if_empty(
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
