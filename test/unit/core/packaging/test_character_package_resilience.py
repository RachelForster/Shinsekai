"""Unit tests for character package resilience against legacy prefix mismatches and subdirs."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
import zipfile

from PIL import Image
import pytest
import yaml

from application.characters import CharacterOperation, CharacterUseCase, parse_character_request
from application.runtime.stores import AppStoresConfigBackend, build_app_stores
from config.config_manager import ConfigManager
from config.models import Character, ModelSprites, Sprite, VoiceReference
from config.sprites.mouth import correction
from core.media.avatar.registry import configure_builtin_formats
from core.packaging.character_package import (
    export_character_package,
    stage_character_package_import,
)
from core.sprite.transitions import sprite_fingerprint


def _make_mouth_bundle(directory: Path, source: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    for name in ("closed", "half", "open"):
        Image.new("RGBA", (12, 8), (220, 150, 160, 220)).save(directory / f"mouth-{name}.png")
    Image.new("RGB", (64, 64), "white").save(directory / "reference.png")
    data = {
        "version": 1,
        "sourceFingerprint": sprite_fingerprint(source),
        "width": 64,
        "height": 64,
        "fps": 0,
        "duration": 0,
        "patchBox": [20, 20, 44, 36],
        "mouths": {name: f"mouth-{name}.png" for name in ("closed", "half", "open")},
        "track": [{"time": 0, "matrix": [1, 0, 0, 1, 0, 0]}],
        "correction": correction(),
    }
    manifest = directory / "manifest.json"
    manifest.write_text(json.dumps(data), encoding="utf-8")
    return manifest


def _make_minimal_l2d(model_dir: Path) -> tuple[Path, Path]:
    model_dir.mkdir(parents=True, exist_ok=True)
    moc = model_dir / "hero.moc3"
    moc.write_bytes(b"MOC3")
    tex_dir = model_dir / "textures"
    tex_dir.mkdir(exist_ok=True)
    tex = tex_dir / "tex0.png"
    Image.new("RGBA", (16, 16), "cyan").save(tex)
    motion_dir = model_dir / "motions"
    motion_dir.mkdir(exist_ok=True)
    motion = motion_dir / "happy.motion3.json"
    motion.write_text(
        json.dumps({"Meta": {"Duration": 1.0, "Fps": 30.0}, "Curves": []}),
        encoding="utf-8",
    )
    state_dir = model_dir / "states"
    state_dir.mkdir(exist_ok=True)
    state_file = state_dir / "happy.state.json"
    state_file.write_text(
        json.dumps(
            {"parameters": {}, "expressions": [], "motion": "motions/happy.motion3.json"}
        ),
        encoding="utf-8",
    )
    model_json = model_dir / "hero.model3.json"
    model_json.write_text(
        json.dumps(
            {
                "Version": 3,
                "FileReferences": {
                    "Moc": "hero.moc3",
                    "Textures": ["textures/tex0.png"],
                    "Motions": {"Happy": [{"File": "motions/happy.motion3.json"}]},
                },
            }
        ),
        encoding="utf-8",
    )
    return model_json, state_file


def test_export_rescues_legacy_mismatched_prefix_assets(tmp_path: Path) -> None:
    """Reproduces the 希耶尔.zip pattern (prefix='Ciel' while sprites stayed in char_1) and rescues all assets."""
    configure_builtin_formats()
    src = tmp_path / "src"
    old_sprite_dir = src / "data" / "sprite" / "char_1"
    old_speech_dir = src / "data" / "speech" / "char_1"
    new_speech_dir = src / "data" / "speech" / "Ciel"
    old_sprite_dir.mkdir(parents=True)
    old_speech_dir.mkdir(parents=True)
    new_speech_dir.mkdir(parents=True)

    sprite_file = old_sprite_dir / "01_hands_behind.png"
    Image.new("RGBA", (64, 64), "red").save(sprite_file)
    mouth_manifest = _make_mouth_bundle(old_sprite_dir / "mouth-sync" / "b1", sprite_file)
    old_voice = old_speech_dir / "sprite_1.wav"
    old_voice.write_bytes(b"RIFFsprite1")
    new_voice = new_speech_dir / "02.wav"
    new_voice.write_bytes(b"RIFFsprite2")
    sprite2_file = old_sprite_dir / "02_smile.png"
    Image.new("RGBA", (64, 64), "blue").save(sprite2_file)
    voice_ref_file = old_speech_dir / "voice_refs" / "vref_happy_abc.wav"
    voice_ref_file.parent.mkdir(parents=True, exist_ok=True)
    voice_ref_file.write_bytes(b"RIFFhappy")
    l2d_model, l2d_motion = _make_minimal_l2d(old_sprite_dir / "avatars" / "l2d")

    char = Character(
        name="希耶尔",
        color="#ffffff",
        sprite_prefix="Ciel",
        avatar_type="static",
        sprites=[
            Sprite(
                path=sprite_file.as_posix(),
                voice_path=old_voice.as_posix(),
                voice_type="fallback",
                mouth_sync=mouth_manifest.as_posix(),
            ),
            Sprite(
                path=sprite2_file.as_posix(),
                voice_path=new_voice.as_posix(),
                voice_type="fallback",
            ),
        ],
        avatars={
            "l2d": ModelSprites(
                model_path=l2d_model.as_posix(),
                sprites=[Sprite(path=l2d_motion.as_posix(), voice_type="preset")],
                emotion_tags="1: happy",
            )
        },
        voice_references=[
            VoiceReference(
                id="vr1",
                path=voice_ref_file.as_posix(),
                emotion="happy",
                trigger_tag="happy",
                text="hello",
                lang="zh",
            )
        ],
    )

    archive = tmp_path / "希耶尔.char"
    export_character_package(
        [char],
        archive,
        sprite_dir=src / "data" / "sprite",
        speech_dir=src / "data" / "speech",
        model_dir=src / "data" / "models",
    )

    with zipfile.ZipFile(archive, "r") as zf:
        names = set(zf.namelist())
        assert "sprites/Ciel/01_hands_behind.png" in names
        assert "sprites/Ciel/02_smile.png" in names
        assert "sprites/Ciel/mouth-sync/b1/manifest.json" in names
        assert "sprites/Ciel/avatars/l2d/hero.model3.json" in names
        assert "speech/Ciel/sprite_1.wav" in names
        assert "speech/Ciel/02.wav" in names

    dst = tmp_path / "dst"
    staged = stage_character_package_import(
        archive,
        existing_names=(),
        existing_prefixes=(),
        sprite_dir=dst / "data" / "sprite",
        speech_dir=dst / "data" / "speech",
        model_dir=dst / "data" / "models",
        cwd_base=dst,
    )
    imported = staged.characters[0]
    assert len(imported.sprites) == 2
    for sp in imported.sprites:
        assert (dst / sp.path).is_file()
        assert (dst / sp.voice_path).is_file()
    assert Path(imported.sprites[0].mouth_sync).is_file()
    assert Path(imported.avatars["l2d"].model_path).is_file()
    assert (dst / imported.voice_references[0].path).is_file()


def test_export_deduplicates_rescued_sprite_basename_collisions(tmp_path: Path) -> None:
    src = tmp_path / "src"
    dir_a = src / "data" / "sprite" / "legacy_a"
    dir_b = src / "data" / "sprite" / "legacy_b"
    dir_a.mkdir(parents=True)
    dir_b.mkdir(parents=True)
    img_a = dir_a / "smile.png"
    img_b = dir_b / "smile.png"
    img_a.write_bytes(b"PNG_A")
    img_b.write_bytes(b"PNG_B")

    char = Character(
        name="Duo",
        color="#ffffff",
        sprite_prefix="duo_new",
        sprites=[Sprite(path=img_a.as_posix()), Sprite(path=img_b.as_posix())],
    )
    archive = tmp_path / "duo.char"
    export_character_package(
        [char],
        archive,
        sprite_dir=src / "data" / "sprite",
        speech_dir=src / "data" / "speech",
        model_dir=src / "data" / "models",
    )

    dst = tmp_path / "dst"
    staged = stage_character_package_import(
        archive,
        existing_names=(),
        existing_prefixes=(),
        sprite_dir=dst / "data" / "sprite",
        speech_dir=dst / "data" / "speech",
        model_dir=dst / "data" / "models",
        cwd_base=dst,
    )
    restored = staged.characters[0]
    assert [Path(sp.path).name for sp in restored.sprites] == ["smile.png", "smile_1.png"]
    assert (dst / restored.sprites[0].path).read_bytes() == b"PNG_A"
    assert (dst / restored.sprites[1].path).read_bytes() == b"PNG_B"


def test_export_import_preserves_subdirectory_static_sprites(tmp_path: Path) -> None:
    src = tmp_path / "src"
    casual = src / "data" / "sprite" / "sub" / "casual" / "smile.png"
    formal = src / "data" / "sprite" / "sub" / "formal" / "smile.png"
    casual.parent.mkdir(parents=True)
    formal.parent.mkdir(parents=True)
    casual.write_bytes(b"CASUAL")
    formal.write_bytes(b"FORMAL")

    char = Character(
        name="Sub",
        color="#ffffff",
        sprite_prefix="sub",
        sprites=[Sprite(path=casual.as_posix()), Sprite(path=formal.as_posix())],
    )
    archive = tmp_path / "sub.char"
    export_character_package(
        [char],
        archive,
        sprite_dir=src / "data" / "sprite",
        speech_dir=src / "data" / "speech",
        model_dir=src / "data" / "models",
    )

    with zipfile.ZipFile(archive, "r") as zf:
        entries = yaml.safe_load(zf.read("character.yaml").decode("utf-8"))
        assert [s["path"] for s in entries[0]["sprites"]] == ["casual/smile.png", "formal/smile.png"]

    dst = tmp_path / "dst"
    staged = stage_character_package_import(
        archive,
        existing_names=(),
        existing_prefixes=(),
        sprite_dir=dst / "data" / "sprite",
        speech_dir=dst / "data" / "speech",
        model_dir=dst / "data" / "models",
        cwd_base=dst,
    )
    restored = staged.characters[0]
    assert (dst / restored.sprites[0].path).read_bytes() == b"CASUAL"
    assert (dst / restored.sprites[1].path).read_bytes() == b"FORMAL"


def test_use_case_export_resolves_project_root_when_cwd_differs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project_root = tmp_path / "app"
    other_cwd = tmp_path / "elsewhere"
    project_root.mkdir()
    other_cwd.mkdir()
    monkeypatch.chdir(other_cwd)

    stores = build_app_stores(project_root, bind_globals=False)
    try:
        cm = object.__new__(ConfigManager)
        cm._backend = AppStoresConfigBackend(stores)
        cm._config = None
        cm.reload()

        sprite_file = stores.layout.media_dir("sprite") / "ciel" / "01.png"
        sprite_file.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGBA", (32, 32), "green").save(sprite_file)
        char = Character(
            id="char-ciel",
            name="Ciel",
            color="#ffffff",
            sprite_prefix="ciel",
            sprites=[Sprite(path="data/sprite/ciel/01.png")],
        )
        stores.characters.put(char.id, char)

        state = SimpleNamespace(
            project_root_dir=str(project_root),
            template_dir_path=str(project_root / "data" / "character_templates"),
            config_manager=cm,
            character_manager=SimpleNamespace(),
            stores=stores,
        )
        uc = CharacterUseCase(state, file_access_roots=(tmp_path,))
        result = uc.execute(parse_character_request(CharacterOperation.EXPORT, {"name": "Ciel"}))
        archive = project_root / result.path
        assert archive.is_file()
        with zipfile.ZipFile(archive, "r") as zf:
            assert "sprites/ciel/01.png" in set(zf.namelist())
    finally:
        stores.close()
