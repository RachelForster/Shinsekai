"""Unit tests for character directory and asset path relocation when changing sprite_prefix."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import wave
import zipfile

import numpy as np
from PIL import Image
import pytest

from application.characters import (
    CharacterOperation,
    CharacterUseCase,
    parse_character_request,
)
from application.characters.persistence import CatalogCharacterTarget
from application.runtime.stores import AppStoresConfigBackend, build_app_stores
from config.character_ops import CharacterProfileError, save_character_patch
from config.config_manager import ConfigManager
from config.models import (
    Character,
    ModelSprites,
    Sprite,
    SpriteTransition,
    VoiceReference,
)
from core.storage.in_memory import InMemoryCatalogStore


class _InMemoryCharacterCatalog(InMemoryCatalogStore[str, Character]):
    def __init__(self, initial: Character) -> None:
        super().__init__(
            "characters",
            key_of=lambda char: char.id,
            unique_indexes={"name": lambda char: char.name},
            case_insensitive_indexes=frozenset({"name"}),
        )
        self.put(initial.id, initial)

    def get_by_name(self, name: str) -> Character | None:
        return self.get_by_column("name", name)

    def ensure_self_persona(self) -> Character | None:
        return None


def _make_wav(path: Path, seconds: float = 4.0) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    rate = 16000
    t = np.arange(int(round(seconds * rate)), dtype=np.float32) / float(rate)
    pcm = (0.2 * np.sin(2.0 * np.pi * 220.0 * t) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(pcm.tobytes())
    return path


def _make_target(char: Character) -> tuple[CatalogCharacterTarget, _InMemoryCharacterCatalog]:
    catalog = _InMemoryCharacterCatalog(char)
    return CatalogCharacterTarget(catalog), catalog


def test_prefix_change_renames_directories_and_rewrites_managed_paths(tmp_path: Path) -> None:
    sprite_dir = tmp_path / "data" / "sprite"
    speech_dir = tmp_path / "data" / "speech"
    model_dir = tmp_path / "data" / "models"

    old_sprite = sprite_dir / "char_1" / "01.png"
    old_sprite_2 = sprite_dir / "char_1" / "02.png"
    old_mouth = sprite_dir / "char_1" / "mouth-sync" / "b1" / "manifest.json"
    old_clip = sprite_dir / "char_1" / "transitions" / "bridge.webm"
    old_avatar_model = sprite_dir / "char_1" / "avatars" / "l2d" / "hero.model3.json"
    old_avatar_motion = sprite_dir / "char_1" / "avatars" / "l2d" / "motions" / "happy.motion3.json"
    old_avatar_voice = speech_dir / "char_1" / "av_happy.wav"
    old_voice = speech_dir / "char_1" / "sprite_1.wav"
    old_voice_ref = speech_dir / "char_1" / "voice_refs" / "vref_happy.wav"
    old_gpt = model_dir / "char_1" / "char.ckpt"
    old_refer = model_dir / "char_1" / "ref.wav"
    external_sovits = tmp_path / "external" / "shared.pth"
    sibling_extra = sprite_dir / "char_1_extra" / "keep.png"

    for file_path in (
        old_sprite,
        old_sprite_2,
        old_mouth,
        old_clip,
        old_avatar_model,
        old_avatar_motion,
        old_avatar_voice,
        old_voice,
        old_voice_ref,
        old_gpt,
        old_refer,
        external_sovits,
        sibling_extra,
    ):
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_bytes(b"data")

    char = Character(
        id="char-ciel",
        name="希耶尔",
        color="#ffffff",
        sprite_prefix="char_1",
        sprites=[
            Sprite(
                path="data/sprite/char_1/01.png",
                voice_path="data/speech/char_1/sprite_1.wav",
                voice_type="fallback",
                mouth_sync=old_mouth.as_posix(),
            ),
            Sprite(
                path=old_sprite_2.as_posix(),
                voice_path="https://example.com/voice.wav",
                voice_type="fallback",
            ),
        ],
        sprite_transitions=[
            SpriteTransition(
                from_path="data/sprite/char_1/01.png",
                to_path=old_sprite_2.as_posix(),
                path=old_clip.as_posix(),
                from_fingerprint="a" * 64,
                to_fingerprint="b" * 64,
            )
        ],
        avatars={
            "l2d": ModelSprites(
                model_path=old_avatar_model.as_posix(),
                sprites=[
                    Sprite(
                        path=old_avatar_motion.as_posix(),
                        voice_path=old_avatar_voice.as_posix(),
                        voice_type="preset",
                    )
                ],
            )
        },
        avatar_state_history={old_avatar_model.as_posix(): ["motions/happy.motion3.json"]},
        voice_references=[VoiceReference(id="vr-1", path=old_voice_ref.as_posix(), trigger_tag="happy")],
        gpt_model_path=old_gpt.as_posix(),
        sovits_model_path=external_sovits.as_posix(),
        refer_audio_path="data/models/char_1/ref.wav",
    )
    target, _ = _make_target(char)

    saved, renamed_from, created = save_character_patch(
        target,
        {"id": char.id, "name": "希耶尔", "sprite_prefix": "Ciel"},
        target_id=char.id,
        upload_dir=sprite_dir,
        voice_dir=speech_dir,
        model_dir=model_dir,
        project_root=tmp_path,
    )

    assert created is False
    assert renamed_from is None
    assert saved.sprite_prefix == "Ciel"

    assert not (sprite_dir / "char_1").exists()
    assert not (speech_dir / "char_1").exists()
    assert not (model_dir / "char_1").exists()
    assert (sprite_dir / "Ciel" / "01.png").is_file()
    assert (speech_dir / "Ciel" / "sprite_1.wav").is_file()
    assert (model_dir / "Ciel" / "char.ckpt").is_file()
    assert sibling_extra.is_file()

    assert saved.sprites[0].path == "data/sprite/Ciel/01.png"
    assert saved.sprites[0].voice_path == "data/speech/Ciel/sprite_1.wav"
    assert saved.sprites[0].mouth_sync == (sprite_dir / "Ciel" / "mouth-sync" / "b1" / "manifest.json").as_posix()
    assert saved.sprites[1].path == (sprite_dir / "Ciel" / "02.png").as_posix()
    assert saved.sprites[1].voice_path == "https://example.com/voice.wav"
    assert saved.sprite_transitions[0].from_path == "data/sprite/Ciel/01.png"
    assert saved.sprite_transitions[0].to_path == (sprite_dir / "Ciel" / "02.png").as_posix()
    assert saved.sprite_transitions[0].path == (sprite_dir / "Ciel" / "transitions" / "bridge.webm").as_posix()

    new_model_path = (sprite_dir / "Ciel" / "avatars" / "l2d" / "hero.model3.json").as_posix()
    assert saved.avatars["l2d"].model_path == new_model_path
    assert saved.avatars["l2d"].sprites[0].path == (
        sprite_dir / "Ciel" / "avatars" / "l2d" / "motions" / "happy.motion3.json"
    ).as_posix()
    assert saved.avatars["l2d"].sprites[0].voice_path == (speech_dir / "Ciel" / "av_happy.wav").as_posix()
    assert new_model_path in saved.avatar_state_history
    assert saved.voice_references[0].path == (speech_dir / "Ciel" / "voice_refs" / "vref_happy.wav").as_posix()
    assert saved.gpt_model_path == (model_dir / "Ciel" / "char.ckpt").as_posix()
    assert saved.sovits_model_path == external_sovits.as_posix()
    assert saved.refer_audio_path == "data/models/Ciel/ref.wav"


def test_prefix_change_handles_case_only_rename(tmp_path: Path) -> None:
    sprite_dir = tmp_path / "data" / "sprite"
    speech_dir = tmp_path / "data" / "speech"
    model_dir = tmp_path / "data" / "models"
    (sprite_dir / "ciel").mkdir(parents=True)
    (sprite_dir / "ciel" / "smile.png").write_bytes(b"png")

    char = Character(
        id="char-case",
        name="Ciel",
        color="#ffffff",
        sprite_prefix="ciel",
        sprites=[Sprite(path="data/sprite/ciel/smile.png")],
    )
    target, _ = _make_target(char)

    saved, _, _ = save_character_patch(
        target,
        {"id": char.id, "name": "Ciel", "sprite_prefix": "Ciel"},
        target_id=char.id,
        upload_dir=sprite_dir,
        voice_dir=speech_dir,
        model_dir=model_dir,
        project_root=tmp_path,
    )

    assert [entry.name for entry in sprite_dir.iterdir()] == ["Ciel"]
    assert (sprite_dir / "Ciel" / "smile.png").is_file()
    assert saved.sprite_prefix == "Ciel"
    assert saved.sprites[0].path == "data/sprite/Ciel/smile.png"


def test_prefix_change_rolls_back_on_target_conflict_or_db_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sprite_dir = tmp_path / "data" / "sprite"
    speech_dir = tmp_path / "data" / "speech"
    model_dir = tmp_path / "data" / "models"
    (sprite_dir / "old_pref").mkdir(parents=True)
    (sprite_dir / "old_pref" / "a.png").write_bytes(b"a")
    (speech_dir / "old_pref").mkdir(parents=True)
    (speech_dir / "old_pref" / "v.wav").write_bytes(b"v")
    (speech_dir / "new_pref").mkdir(parents=True)
    (speech_dir / "new_pref" / "blocker.wav").write_bytes(b"conflict")

    char = Character(
        id="char-rb",
        name="Mika",
        color="#ffffff",
        sprite_prefix="old_pref",
        sprites=[Sprite(path=(sprite_dir / "old_pref" / "a.png").as_posix())],
    )
    target, catalog = _make_target(char)

    with pytest.raises(CharacterProfileError):
        save_character_patch(
            target,
            {"id": char.id, "name": "Mika", "sprite_prefix": "new_pref"},
            target_id=char.id,
            upload_dir=sprite_dir,
            voice_dir=speech_dir,
            model_dir=model_dir,
            project_root=tmp_path,
        )

    assert (sprite_dir / "old_pref" / "a.png").is_file()
    assert not (sprite_dir / "new_pref").exists()
    assert catalog.get(char.id).sprite_prefix == "old_pref"

    # Remove conflict, then fail during DB save -> both renamed dirs must roll back.
    (speech_dir / "new_pref" / "blocker.wav").unlink()
    monkeypatch.setattr(
        target,
        "save_character",
        lambda _c: (_ for _ in ()).throw(RuntimeError("db down")),
    )
    with pytest.raises(RuntimeError, match="db down"):
        save_character_patch(
            target,
            {"id": char.id, "name": "Mika", "sprite_prefix": "new_pref"},
            target_id=char.id,
            upload_dir=sprite_dir,
            voice_dir=speech_dir,
            model_dir=model_dir,
            project_root=tmp_path,
        )

    assert (sprite_dir / "old_pref" / "a.png").is_file()
    assert (speech_dir / "old_pref" / "v.wav").is_file()
    assert not (sprite_dir / "new_pref").exists()


def test_end_to_end_create_upload_rename_prefix_export_and_import(tmp_path: Path) -> None:
    src_root = tmp_path / "src_app"
    dst_root = tmp_path / "dst_app"
    src_root.mkdir()
    dst_root.mkdir()
    input_img = tmp_path / "01_hands_behind.png"
    Image.new("RGBA", (64, 64), "purple").save(input_img)
    input_wav = _make_wav(tmp_path / "01.wav", seconds=2.0)

    src_stores = build_app_stores(src_root, bind_globals=False)
    dst_stores = build_app_stores(dst_root, bind_globals=False)
    try:
        src_cm = object.__new__(ConfigManager)
        src_cm._backend = AppStoresConfigBackend(src_stores)
        src_cm._config = None
        src_cm.reload()
        src_uc = CharacterUseCase(
            SimpleNamespace(
                project_root_dir=str(src_root),
                template_dir_path=str(src_root / "data" / "character_templates"),
                config_manager=src_cm,
                character_manager=SimpleNamespace(),
                stores=src_stores,
            ),
            file_access_roots=(tmp_path,),
        )

        # 1. Create Chinese character with auto prefix "char_1".
        created = src_uc.execute(
            parse_character_request(
                CharacterOperation.SAVE,
                {"character": {"name": "希耶尔", "color": "#ffffff", "sprite_prefix": "char_1"}},
            )
        )
        # 2. Upload static sprite and voice under char_1.
        src_uc.execute(
            parse_character_request(
                CharacterOperation.UPLOAD_SPRITES,
                {"name": "希耶尔", "paths": [str(input_img)]},
            )
        )
        src_uc.execute(
            parse_character_request(
                CharacterOperation.UPLOAD_SPRITE_VOICE,
                {"name": "希耶尔", "spriteIndex": 0, "voicePath": str(input_wav), "voiceText": ""},
            )
        )
        # 3. Change sprite_prefix from char_1 to Ciel.
        updated = src_uc.execute(
            parse_character_request(
                CharacterOperation.SAVE,
                {
                    "id": created["id"],
                    "originalName": "希耶尔",
                    "character": {"id": created["id"], "name": "希耶尔", "color": "#ffffff", "sprite_prefix": "Ciel"},
                },
            )
        )
        assert updated["sprite_prefix"] == "Ciel"
        assert "Ciel" in updated["sprites"][0]["path"]
        assert not (src_stores.layout.media_dir("sprite") / "char_1").exists()
        assert (src_stores.layout.media_dir("sprite") / "Ciel" / "01_hands_behind.png").is_file()

        # 4. Export .char package and inspect zip contents.
        exported = src_uc.execute(parse_character_request(CharacterOperation.EXPORT, {"name": "希耶尔"}))
        archive = src_root / exported.path
        with zipfile.ZipFile(archive, "r") as zf:
            names = set(zf.namelist())
            assert "sprites/Ciel/01_hands_behind.png" in names
            assert any(name.startswith("speech/Ciel/voice_01_hands_behind_") for name in names)

        # 5. Re-import into a clean destination environment.
        dst_cm = object.__new__(ConfigManager)
        dst_cm._backend = AppStoresConfigBackend(dst_stores)
        dst_cm._config = None
        dst_cm.reload()
        dst_uc = CharacterUseCase(
            SimpleNamespace(
                project_root_dir=str(dst_root),
                template_dir_path=str(dst_root / "data" / "character_templates"),
                config_manager=dst_cm,
                character_manager=SimpleNamespace(),
                stores=dst_stores,
            ),
            file_access_roots=(tmp_path,),
        )
        imported = dst_uc.execute(
            parse_character_request(CharacterOperation.IMPORT, {"paths": [str(archive)]})
        )
        assert len(imported) == 1
        assert Path(imported[0]["sprites"][0]["path"]).is_file()
        assert Path(imported[0]["sprites"][0]["voice_path"]).is_file()
    finally:
        src_stores.close()
        dst_stores.close()
