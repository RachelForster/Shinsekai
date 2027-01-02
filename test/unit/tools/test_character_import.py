"""Comprehensive tests for character export/import: sprite paths, voice files, fields."""

import contextlib
from copy import deepcopy
import json
import os
import shutil
import struct
import tempfile
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest
import yaml

from tools import file_util
from config.character_ops.legacy_config import CharacterConfig
from config.models import Character, ModelSprites, Sprite


# ── helpers ────────────────────────────────────────────────────────────────

@pytest.fixture(autouse=True)
def _prevent_export_folder_open(monkeypatch: pytest.MonkeyPatch) -> None:
    def fail_open_folder(output_path):
        pytest.fail(f"test attempted to open export folder for {output_path}")

    monkeypatch.setattr(file_util, "_open_export_folder", fail_open_folder)


def _make_export_zip(root: Path, char_data: dict, *,
                     sprites: dict[str, str] | None = None,
                     speeches: dict[str, str] | None = None) -> Path:
    """Create a minimal .char ZIP simulating what export_character produces."""
    export = root / "export"
    export.mkdir()
    (export / "character.yaml").write_text(
        yaml.dump([char_data], allow_unicode=True), encoding="utf-8"
    )
    prefix = char_data.get("sprite_prefix", "pfx")
    if sprites:
        d = export / "sprites" / prefix
        d.mkdir(parents=True)
        for name, content in sprites.items():
            (d / name).write_text(content)
    if speeches:
        d = export / "speech" / prefix
        d.mkdir(parents=True)
        for name, content in speeches.items():
            (d / name).write_text(content)
    zip_path = root / "test.char"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in export.rglob("*"):
            if f.is_file():
                zf.write(f, f.relative_to(export))
    return zip_path


@contextlib.contextmanager
def _mock_dirs(dest_root: Path):
    """Mock file_util globals to use a temp destination."""
    d = dest_root / "data"
    cfg = d / "config"
    cfg.mkdir(parents=True)
    cy = cfg / "characters.yaml"
    cy.write_text("[]", encoding="utf-8")
    patches = [
        mock.patch.object(file_util, "SPRITE_DIR", d / "sprite"),
        mock.patch.object(file_util, "SPEECH_DIR", d / "speech"),
        mock.patch.object(file_util, "MODEL_DIR", d / "models"),
        mock.patch.object(file_util, "CONFIG_DIR", cfg),
        mock.patch.object(file_util, "CHARACTERS_CONFIG_PATH", cy),
    ]
    for p in patches:
        p.start()
    try:
        yield
    finally:
        for p in patches:
            p.stop()


# ── base data ───────────────────────────────────────────────────────────────

BASIC_CHAR = {
    "name": "Alice",
    "color": "#ff0000",
    "sprite_prefix": "alice",
    "sprite_scale": 1.5,
    "speech_speed": 1.2,
    "speech_volume": 0.8,
    "pronunciation_map": {"Alice": "アリス"},
    "sprites": [
        {"path": "smile.png", "voice_path": "greet.wav", "voice_text": "hello"},
        {"path": "angry.png"},
    ],
    "emotion_tags": "1: smile\n2: angry",
    "character_setting": "A girl.",
    "relation_graph": {
        "nodes": [{"key": "Alice"}, {"key": "Bob"}],
        "edges": [{"source": "Alice", "target": "Bob", "temperature": 6, "content": "Trusted friend"}],
    },
    "prompt_text": "hi",
    "prompt_lang": "ja",
    "gpt_model_path": None,
    "sovits_model_path": None,
    "refer_audio_path": None,
}


# ── Import tests ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("relative_root", [True, False])
@pytest.mark.parametrize("kind", ["l2d", "mmd", "vrm"])
def test_bundled_avatar_import_serve_and_reexport(tmp_path, monkeypatch, relative_root, kind):
    from application.characters.model_files import model_file
    from core.media.avatar.registry import configure_builtin_formats

    configure_builtin_formats()
    source = tmp_path / "source"
    source.mkdir()
    monkeypatch.chdir(source)
    with _mock_dirs(source):
        package_dir = file_util.SPRITE_DIR / f"alice/avatars/{kind}/original"
        package_dir.mkdir(parents=True)
        model = package_dir / "sample.model3.json"
        model.write_text(json.dumps({"Version": 3, "FileReferences": {"Moc": "sample.moc3", "Textures": ["texture.png"]}}))
        (package_dir / "sample.moc3").write_bytes(b"moc")
        (package_dir / "texture.png").write_bytes(b"texture")
        value = {"parameters": {}, "expressions": [], "motion": ""}
        if kind == "mmd":
            from test.fixtures.pmx import pmx_bytes
            from test.fixtures.mmd_motion import vmd_bytes
            model = package_dir / "sample.pmx"
            model.write_bytes(pmx_bytes("texture.png"))
            (package_dir / "wave.vmd").write_bytes(vmd_bytes())
            value = {"morphs": {}, "mouthMorph": "", "blinkMorph": "", "motion": "wave.vmd"}
        if kind == "vrm":
            model = package_dir / "sample.vrm"
            for target, extension in ((model, "VRMC_vrm"), (package_dir / "wave.vrma", "VRMC_vrm_animation")):
                document = {"asset": {"version": "2.0"}, "extensions": {extension: {}}}
                payload = json.dumps(document).encode("utf-8")
                payload += b" " * (-len(payload) % 4)
                target.write_bytes(struct.pack("<4sIIII", b"glTF", 2, 20 + len(payload), len(payload), 0x4E4F534A) + payload)
            value = {"expressions": {"happy": 0.5}, "bones": {}, "motion": "wave.vrma"}
        state_file = package_dir / "smile.json"
        state_file.write_text(json.dumps(value))
        voice = package_dir / "smile.wav"
        voice.write_bytes(b"voice")
        config = CharacterConfig.parse_dic(dict(BASIC_CHAR, sprites=[], avatar_type=kind, avatars={
            kind: {"model_path": str(model), "sprites": [{"path": str(state_file), "voice_path": str(voice)}],
                    "emotion_tags": "立绘 1：smile\n"},
        }))
        expected = deepcopy(config.avatars)
        output = tmp_path / "source.char"
        file_util.export_character([config], str(output), open_folder=False)
        assert config.avatars == expected

    destination = tmp_path / "destination"
    destination.mkdir()
    monkeypatch.chdir(destination)
    with _mock_dirs(destination):
        if relative_root:
            monkeypatch.setattr(file_util, "SPRITE_DIR", Path("data/sprite"))
        imported = file_util.import_character(str(output))[0]
        bank = imported.avatars[kind]
        for path in (bank["model_path"], bank["sprites"][0]["path"], bank["sprites"][0]["voice_path"]):
            assert Path(path).is_absolute() and Path(path).is_file()
        persisted = yaml.safe_load(file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8"))
        state = SimpleNamespace(project_root_dir=str(destination),
                                config_manager=SimpleNamespace(config=SimpleNamespace(
                                    characters=[Character.model_validate(persisted[0])])))
        # Serving must use the destination project, not whichever cwd the caller has.
        monkeypatch.chdir(tmp_path)
        assert model_file(state, bank["model_path"], model.name).read_bytes() == model.read_bytes()
        assert model_file(state, bank["model_path"], "smile.json").read_bytes() == state_file.read_bytes()
        if kind == "mmd":
            assert model_file(state, bank["model_path"], "wave.vmd").read_bytes() == (package_dir / "wave.vmd").read_bytes()
        if kind == "vrm":
            assert model_file(state, bank["model_path"], "wave.vrma").read_bytes() == (package_dir / "wave.vrma").read_bytes()
        monkeypatch.chdir(destination)
        reexport = tmp_path / "reexport.char"
        expected = deepcopy(imported.avatars)
        file_util.export_character([imported], str(reexport), open_folder=False)
        assert imported.avatars == expected
        with zipfile.ZipFile(reexport) as package:
            exported = yaml.safe_load(package.read("character.yaml"))[0]
            exported_bank = exported["avatars"][kind]
            for path in (exported_bank["model_path"], exported_bank["sprites"][0]["path"],
                         exported_bank["sprites"][0]["voice_path"]):
                assert not Path(path).is_absolute()
                assert f"sprites/alice/{path}" in package.namelist()


@pytest.mark.parametrize("failure", ["directory", "non-directory-parent", "truncated"])
def test_invalid_bundled_mmd_states_fail_before_any_assets_or_config_are_published(tmp_path, monkeypatch, failure):
    from core.media.avatar.registry import configure_builtin_formats
    from test.fixtures.pmx import pmx_bytes

    configure_builtin_formats()
    monkeypatch.chdir(tmp_path)
    relative = "avatars/mmd/model"
    motion = "bad.vmd/child.vmd" if failure == "non-directory-parent" else "bad.vmd"
    config = {**BASIC_CHAR, "sprites": [], "avatar_type": "mmd", "avatars": {
        "mmd": {"model_path": f"{relative}/model.pmx", "sprites": [{"path": f"{relative}/pose.json"}]},
    }}
    archive = tmp_path / "bad.char"
    with zipfile.ZipFile(archive, "w") as package:
        package.writestr("character.yaml", yaml.safe_dump([config]))
        prefix = f"sprites/alice/{relative}"
        package.writestr(f"{prefix}/model.pmx", pmx_bytes())
        package.writestr(f"{prefix}/pose.json", json.dumps({
            "morphs": {}, "mouthMorph": "", "blinkMorph": "", "motion": motion,
        }))
        package.writestr(f"{prefix}/bad.vmd/" if failure == "directory" else f"{prefix}/bad.vmd", b"broken")
    with _mock_dirs(tmp_path):
        before = file_util.CHARACTERS_CONFIG_PATH.read_bytes()
        with pytest.raises(ValueError):
            file_util.import_character(str(archive))
        assert file_util.CHARACTERS_CONFIG_PATH.read_bytes() == before
        assert not (file_util.SPRITE_DIR / "alice").exists()


def test_char_import_rebuilds_external_dependency_index_and_cold_serving_never_parses_motion(tmp_path, monkeypatch):
    from application.characters.model_files import model_file
    from core.media.avatar import mmd
    from core.media.avatar.registry import configure_builtin_formats
    from test.fixtures.pmx import pmx_bytes
    from test.fixtures.mmd_motion import vmd_bytes

    configure_builtin_formats()
    monkeypatch.chdir(tmp_path)
    relative = "avatars/mmd/model"
    config = {**BASIC_CHAR, "sprites": [], "avatar_type": "mmd", "avatars": {
        "mmd": {"model_path": f"{relative}/model.pmx", "sprites": [{"path": f"{relative}/pose.json"}]},
    }}
    archive = tmp_path / "indexed.char"
    with zipfile.ZipFile(archive, "w") as package:
        package.writestr("character.yaml", yaml.safe_dump([config]))
        prefix = f"sprites/alice/{relative}"
        package.writestr(f"{prefix}/model.pmx", pmx_bytes())
        package.writestr(f"{prefix}/pose.json", json.dumps({
            "morphs": {}, "mouthMorph": "", "blinkMorph": "", "motion": "wave.vmd",
        }))
        package.writestr(f"{prefix}/wave.vmd", vmd_bytes())
        package.writestr(f"{prefix}/secret.txt", "not a dependency")
        package.writestr(f"{prefix}/.pose.json.dependencies.json", json.dumps({"files": [{"path": "secret.txt"}]}))
    with _mock_dirs(tmp_path):
        imported = file_util.import_character(str(archive))[0]
        state = SimpleNamespace(project_root_dir=str(tmp_path), config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=[Character.model_validate(imported.__dict__)])))
        mmd._metadata.cache_clear()
        mmd._cached_texture_paths.cache_clear()
        monkeypatch.setattr(mmd, "inspect_motion", lambda *args: pytest.fail("Cold resource request parsed motion"))
        model = imported.avatars["mmd"]["model_path"]
        assert model_file(state, model, "wave.vmd").is_file()
        with pytest.raises(PermissionError):
            model_file(state, model, "secret.txt")


def test_char_export_excludes_in_flight_preset_batches(tmp_path, monkeypatch):
    from core.media.asset_import import PendingAssetBatch

    monkeypatch.chdir(tmp_path)
    with _mock_dirs(tmp_path):
        states = file_util.SPRITE_DIR / "alice/avatars/mmd/model/states"
        with PendingAssetBatch(states) as transaction:
            (transaction.path / "large.vmd").write_bytes(b"uncommitted")
            output = tmp_path / "character.char"
            file_util.export_character([CharacterConfig.parse_dic(BASIC_CHAR)], str(output), open_folder=False)
            with zipfile.ZipFile(output) as archive:
                assert not any(".batch-" in name for name in archive.namelist())


def test_relation_graph_survives_char_export_import(tmp_path):
    graph = {
        "nodes": [{"key": "Alice"}, {"key": "Bob"}],
        "edges": [{"source": "Alice", "target": "Bob", "temperature": 6, "content": "Trusted friend"}],
    }
    config = CharacterConfig.parse_dic(dict(BASIC_CHAR, relation_graph=graph))
    with _mock_dirs(tmp_path):
        output = tmp_path / "out.char"
        file_util.export_character([config], str(output), open_folder=False)
        with zipfile.ZipFile(output) as package:
            exported = yaml.safe_load(package.read("character.yaml"))[0]
        imported = file_util.import_character(str(output))[0]
        saved = yaml.safe_load(file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8"))[0]

    assert config.relation_graph == graph
    assert exported["relation_graph"] == graph
    assert imported.relation_graph == graph
    assert saved["relation_graph"] == graph


def test_import_name_conflict_renames_owner_in_relation_graph(tmp_path):
    graph = {
        "nodes": [{"key": "Alice"}, {"key": "Bob"}, {"key": "Carol"}],
        "edges": [
            {"source": "Alice", "target": "Bob", "temperature": 6, "content": "Friend"},
            {"source": "Bob", "target": "Alice", "temperature": -1, "content": "Rival"},
            {"source": "Bob", "target": "Carol", "temperature": 0, "content": "Knows"},
        ],
    }
    archive = _make_export_zip(tmp_path, dict(BASIC_CHAR, relation_graph=graph))
    existing = {"name": "Alice", "color": "#000", "sprite_prefix": "existing", "relation_graph": graph}
    with _mock_dirs(tmp_path):
        file_util.CHARACTERS_CONFIG_PATH.write_text(yaml.safe_dump([existing], allow_unicode=True), encoding="utf-8")
        imported = file_util.import_character(str(archive))[0]
        saved = yaml.safe_load(file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8"))

    assert imported.name != "Alice"
    assert imported.relation_graph["nodes"] == [{"key": imported.name}, {"key": "Bob"}, {"key": "Carol"}]
    assert [(edge["source"], edge["target"]) for edge in imported.relation_graph["edges"]] == [
        (imported.name, "Bob"), ("Bob", imported.name), ("Bob", "Carol")
    ]
    assert saved[0] == existing
    assert saved[1]["relation_graph"] == imported.relation_graph
    Character.model_validate(saved[1])


def test_import_name_conflict_rejects_owner_node_collision_before_saving(tmp_path):
    graph = {
        "nodes": [{"key": "Alice"}, {"key": "Alice（1）"}],
        "edges": [],
    }
    archive = _make_export_zip(tmp_path, dict(BASIC_CHAR, relation_graph=graph))
    existing = [{"name": "Alice", "color": "#000", "sprite_prefix": "existing"}]
    with _mock_dirs(tmp_path):
        original = yaml.safe_dump(existing, allow_unicode=True)
        file_util.CHARACTERS_CONFIG_PATH.write_text(original, encoding="utf-8")
        with pytest.raises(ValueError, match="Node keys must be unique"):
            file_util.import_character(str(archive))
        assert file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8") == original


@pytest.mark.parametrize("typed", [False, True])
def test_avatar_banks_survive_char_export_import(tmp_path, monkeypatch, typed):
    monkeypatch.chdir(tmp_path)
    motion = tmp_path / "happy.json"
    voice = tmp_path / "happy.wav"
    motion.write_text("{}", encoding="utf-8")
    voice.write_bytes(b"voice")
    banks = {
        "l2d": ModelSprites(
            model_path="models/alice/model.model3.json",
            emotion_tags="1: happy",
            sprites=[Sprite(path=motion, voice_path=voice, voice_text="Hi", voice_type="preset")],
        ),
        "future": ModelSprites(model_path="models/alice/model.future", emotion_tags="future state"),
    }
    crop = {"x": 0.3, "y": 0.4, "zoom": 2.0}
    sprite_crop = {"x": 0.6, "y": 0.2, "zoom": 3.0}
    config = CharacterConfig.parse_dic(dict(
        BASIC_CHAR, sprites=[{"path": "smile.png", "portrait_crop": sprite_crop}],
        portrait_crop=crop, avatar_type=" L2D ",
        avatars=banks if typed else {key: bank.model_dump(mode="json") for key, bank in banks.items()},
    ))
    expected = {key: bank.model_dump(mode="json") for key, bank in banks.items()}
    with _mock_dirs(tmp_path):
        output = tmp_path / "out.char"
        file_util.export_character([config], str(output), open_folder=False)
        with zipfile.ZipFile(output) as package:
            exported = yaml.safe_load(package.read("character.yaml"))[0]
        imported = file_util.import_character(str(output))[0]
        saved = yaml.safe_load(file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8"))[0]

    assert exported["avatar_type"] == "l2d"
    assert exported["avatars"] == expected
    assert imported.avatar_type == "l2d"
    assert imported.avatars == expected
    assert saved["avatar_type"] == "l2d"
    assert saved["avatars"] == expected
    assert exported["portrait_crop"] == imported.portrait_crop == saved["portrait_crop"] == crop
    assert exported["sprites"][0]["portrait_crop"] == sprite_crop
    assert imported.sprites[0]["portrait_crop"] == saved["sprites"][0]["portrait_crop"] == sprite_crop
    restored = Character.model_validate(saved)
    assert restored.avatar_type == "l2d"
    assert restored.model_dump(mode="json")["avatars"] == expected


@pytest.mark.parametrize("fields", [{}, {"avatar_type": None, "avatars": None}])
def test_character_config_defaults_legacy_avatar_fields(fields):
    config = CharacterConfig.parse_dic(dict(BASIC_CHAR, **fields))
    assert config.avatar_type == "static"
    assert config.avatars == {}


class TestImport:
    def test_character_config_parse_preserves_explicit_preset_voice(self):
        from config.character_ops.legacy_config import CharacterConfig

        data = dict(BASIC_CHAR)
        data["sprites"] = [{"path": "smile.png", "voice_path": "greet.wav", "voice_type": "preset"}]

        result = CharacterConfig.parse_dic(data)

        assert result.sprites[0]["voice_type"] == "preset"

    def test_imports_legacy_oversized_brief_without_truncating(self, tmp_path):
        brief = "x" * 101
        data = dict(BASIC_CHAR, character_brief=brief)
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(
                Path(td),
                data,
                sprites={"smile.png": "png"},
                speeches={"greet.wav": "wav"},
            )
            with _mock_dirs(tmp_path):
                imported = file_util.import_character(str(z))

                saved = yaml.safe_load(
                    file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8")
                )
                assert imported[0].character_brief == brief
                assert saved[0]["character_brief"] == brief
                assert (file_util.SPRITE_DIR / "alice" / "smile.png").is_file()
                assert (file_util.SPEECH_DIR / "alice" / "greet.wav").is_file()

    def test_sprite_paths_rewritten(self, tmp_path):
        """Imported sprite paths point to the local data/sprite/{prefix}/ dir."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png", "angry.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        c = result[0]
        for s in c.sprites:
            p = Path(s["path"])
            assert "alice" in str(p)
            assert p.is_file(), f"missing: {p}"

    def test_voice_restored_to_speech_dir(self, tmp_path):
        """Voice files land in data/speech/{prefix}/."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                file_util.import_character(str(z))
                assert (file_util.SPEECH_DIR / "alice" / "greet.wav").is_file()

    def test_voice_path_points_correctly(self, tmp_path):
        """voice_path in the sprite data points to the restored file."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        vp = result[0].sprites[0].get("voice_path")
        assert vp
        assert Path(vp).is_file()

    def test_old_voice_with_voice_text_without_voice_type_imports_as_reference(self, tmp_path):
        """Old character packages used voice_text to mark reference voice semantics."""
        data = dict(BASIC_CHAR)
        data["sprites"] = [{"path": "smile.png", "voice_path": "greet.wav", "voice_text": "hello"}]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(
                Path(td),
                data,
                sprites={"smile.png": "png"},
                speeches={"greet.wav": "wav"},
            )
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))

        assert result[0].sprites[0]["voice_type"] == "reference"

    def test_old_voice_without_voice_text_or_voice_type_imports_as_fallback(self, tmp_path):
        """Old character packages without reference text are fallback sprite voices."""
        data = dict(BASIC_CHAR)
        data["sprites"] = [{"path": "smile.png", "voice_path": "greet.wav"}]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(
                Path(td),
                data,
                sprites={"smile.png": "png"},
                speeches={"greet.wav": "wav"},
            )
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))

        assert result[0].sprites[0]["voice_type"] == "fallback"

    def test_fields_preserved(self, tmp_path):
        """Name, sprite_scale, emotion_tags, voice_text etc. survive import."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png", "angry.png": "png"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        c = result[0]
        assert c.name == "Alice"
        assert c.sprite_scale == 1.5
        assert c.emotion_tags == "1: smile\n2: angry"
        assert c.character_setting == "A girl."
        assert c.prompt_lang == "ja"
        assert len(c.sprites) == 2
        assert c.sprites[0]["voice_text"] == "hello"
        assert "angry.png" in c.sprites[1]["path"]

    def test_name_conflict_renames(self, tmp_path):
        """Duplicate name gets a suffix like 'Alice（1）'."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png"})
            with _mock_dirs(tmp_path):
                # Write pre-existing Alice into the mocked characters.yaml
                file_util.CHARACTERS_CONFIG_PATH.write_text(yaml.dump(
                    [{"name": "Alice", "color": "#000", "sprite_prefix": "x"}],
                    allow_unicode=True,
                ), encoding="utf-8")
                result = file_util.import_character(str(z))
                assert result[0].name != "Alice"
                assert "Alice" in result[0].name

    def test_sprite_prefix_conflict_renames(self, tmp_path):
        """Duplicate prefix gets a suffix; files go to the new directory."""
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), BASIC_CHAR,
                                 sprites={"smile.png": "png"})
            with _mock_dirs(tmp_path):
                # Write pre-existing alice prefix into mocked config
                file_util.CHARACTERS_CONFIG_PATH.write_text(yaml.dump(
                    [{"name": "Bob", "color": "#000", "sprite_prefix": "alice"}],
                    allow_unicode=True,
                ), encoding="utf-8")
                result = file_util.import_character(str(z))
                c = result[0]
                assert c.sprite_prefix != "alice"
                assert "alice" in c.sprite_prefix
                assert (file_util.SPRITE_DIR / c.sprite_prefix / "smile.png").is_file()

    def test_import_without_sprites(self, tmp_path):
        """Character with empty sprites imports without errors."""
        data = dict(BASIC_CHAR, sprites=[])
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), data)
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        assert result[0].sprites == []

    def test_import_without_voice(self, tmp_path):
        """Character with sprites but no speech dir imports fine."""
        data = dict(BASIC_CHAR, sprites=[{"path": "only.png"}])
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), data,
                                 sprites={"only.png": "png"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        assert len(result[0].sprites) == 1
        assert Path(result[0].sprites[0]["path"]).is_file()


# ── Export tests ────────────────────────────────────────────────────────────

class TestExport:
    def test_sprite_paths_are_filenames_only(self, tmp_path):
        """Export rewrites sprite paths to just the filename."""
        with _mock_dirs(tmp_path):
            out = _run_export(BASIC_CHAR, tmp_path)
        with zipfile.ZipFile(out, "r") as zf:
            yaml_data = yaml.safe_load(zf.read("character.yaml"))
        sprites = yaml_data[0]["sprites"]
        assert sprites[0]["path"] == "smile.png"
        assert sprites[1]["path"] == "angry.png"

    def test_voice_paths_are_filenames_only_without_mutating_config(self, tmp_path):
        """Export rewrites YAML voice paths without changing the source config."""
        voice_path = str((tmp_path / "data" / "speech" / "alice" / "greet.wav").resolve())
        data = dict(BASIC_CHAR)
        data["sprites"] = [
            {"path": "smile.png", "voice_path": voice_path, "voice_text": "hello"},
        ]

        with _mock_dirs(tmp_path):
            out = _run_export(data, tmp_path)
        with zipfile.ZipFile(out, "r") as zf:
            yaml_data = yaml.safe_load(zf.read("character.yaml"))

        assert yaml_data[0]["sprites"][0]["voice_path"] == "greet.wav"
        assert data["sprites"][0]["voice_path"] == voice_path

    def test_missing_fields_included(self, tmp_path):
        """pronunciation_map, speech_speed, speech_volume must be in YAML."""
        with _mock_dirs(tmp_path):
            out = _run_export(BASIC_CHAR, tmp_path)
        with zipfile.ZipFile(out, "r") as zf:
            yaml_data = yaml.safe_load(zf.read("character.yaml"))
        c = yaml_data[0]
        assert c["speech_speed"] == 1.2
        assert c["speech_volume"] == 0.8
        assert c["pronunciation_map"] == {"Alice": "アリス"}

    def test_sprite_files_in_zip(self, tmp_path):
        """Sprite PNG files are inside the ZIP."""
        with _mock_dirs(tmp_path):
            # create dummy files under the mocked sprite dir
            sm = file_util.SPRITE_DIR / "alice"
            sm.mkdir(parents=True)
            (sm / "smile.png").write_text("fake")
            (sm / "angry.png").write_text("fake")
            out = str(tmp_path / "out.char")
            _run_export(BASIC_CHAR, tmp_path, output=out)
        with zipfile.ZipFile(out, "r") as zf:
            names = [n.replace("\\", "/") for n in zf.namelist()]
        assert any("alice/smile.png" in n for n in names)
        assert any("alice/angry.png" in n for n in names)

    def test_voice_files_in_zip(self, tmp_path):
        """Speech files are inside the ZIP."""
        with _mock_dirs(tmp_path):
            sp = file_util.SPEECH_DIR / "alice"
            sp.mkdir(parents=True)
            (sp / "greet.wav").write_text("fake")
            out = str(tmp_path / "out.char")
            _run_export(BASIC_CHAR, tmp_path, output=out)
        with zipfile.ZipFile(out, "r") as zf:
            names = [n.replace("\\", "/") for n in zf.namelist()]
        assert any("alice/greet.wav" in n for n in names)

    def test_manifest_json_created(self, tmp_path):
        """Export produces a manifest.json."""
        with _mock_dirs(tmp_path):
            out = _run_export(BASIC_CHAR, tmp_path)
        with zipfile.ZipFile(out, "r") as zf:
            manifest = json.loads(zf.read("manifest.json"))
        assert "original_paths" in manifest

    def test_export_accepts_open_folder_false(self, tmp_path, monkeypatch):
        """React bridge exports should not open a native folder."""
        from config.character_ops.legacy_config import CharacterConfig

        def fail_open_folder(output_path):
            pytest.fail(f"export opened folder for {output_path}")

        monkeypatch.setattr(file_util, "_open_export_folder", fail_open_folder)
        cc = CharacterConfig.parse_dic(char_data=BASIC_CHAR)
        output = tmp_path / "out.char"

        with _mock_dirs(tmp_path):
            file_util.export_character([cc], str(output), open_folder=False)

        assert output.is_file()


def _run_export(char_data: dict, tmp_path: Path, output: str | None = None) -> str:
    """Export a CharacterConfig and return the path."""
    from config.character_ops.legacy_config import CharacterConfig
    cc = CharacterConfig.parse_dic(char_data=char_data)
    out = output or str(tmp_path / "out.char")
    file_util.export_character([cc], out, open_folder=False)
    return out


# ── Backward compat ─────────────────────────────────────────────────────────

class TestBackwardCompat:
    """Old export formats (full paths in sprite.path) must still import correctly."""

    @pytest.mark.parametrize("graph_format", ["missing", "null"])
    def test_import_legacy_character_preserves_fields(self, tmp_path, graph_format):
        old = dict(BASIC_CHAR)
        old.pop("relation_graph")
        if graph_format == "null":
            old["relation_graph"] = None
        package = _make_export_zip(tmp_path, old)
        with _mock_dirs(tmp_path):
            imported = file_util.import_character(str(package))[0]
            saved = yaml.safe_load(file_util.CHARACTERS_CONFIG_PATH.read_text(encoding="utf-8"))[0]
        assert imported.relation_graph == saved["relation_graph"] == {}

    def test_old_relative_paths(self, tmp_path):
        """Sprite paths like 'data/sprites/alice/smile.png' from old exports."""
        old = dict(BASIC_CHAR)
        old["sprites"] = [
            {"path": "data/sprites/alice/smile.png",
             "voice_path": "data/speech/alice/greet.wav", "voice_text": "hi"},
        ]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        c = result[0]
        assert Path(c.sprites[0]["path"]).is_file()
        vp = c.sprites[0].get("voice_path")
        assert vp and Path(vp).is_file()

    def test_old_absolute_paths(self, tmp_path):
        """Sprite paths like 'C:\\...\\data\\sprites\\alice\\smile.png' from old exports."""
        old = dict(BASIC_CHAR)
        fake_abs = str(Path("C:/somewhere/data/sprites/alice/smile.png"))
        old["sprites"] = [{"path": fake_abs}]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        assert Path(result[0].sprites[0]["path"]).is_file()

    def test_old_posix_absolute_sprite_path(self, tmp_path):
        """Sprite paths like '/opt/app/data/sprite/alice/smile.png' from old exports."""
        old = dict(BASIC_CHAR)
        old["sprites"] = [{"path": "/opt/app/data/sprite/alice/smile.png"}]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        assert Path(result[0].sprites[0]["path"]).is_file()

    def test_old_absolute_voice_path(self, tmp_path):
        """voice_path with a legacy absolute host path resolves to restored speech."""
        old = dict(BASIC_CHAR)
        old["sprites"] = [
            {"path": "smile.png",
             "voice_path": "C:\\somewhere\\data\\speech\\alice\\greet.wav",
             "voice_text": "hi"},
        ]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        vp = result[0].sprites[0].get("voice_path")
        assert vp and Path(vp).is_file()
        assert Path(vp).name == "greet.wav"

    @pytest.mark.parametrize(
        ("field", "bad_path"),
        [
            ("path", "../evil.png"),
            ("path", "bad\0.png"),
            ("path", "/tmp/C:evil.png"),
            ("voice_path", "../evil.wav"),
            ("voice_path", "/opt/app/../evil.wav"),
            ("voice_path", "C:\\tmp\\C:evil.wav"),
        ],
    )
    def test_rejects_unsafe_sprite_or_voice_paths(self, tmp_path, field, bad_path):
        """Relaxed legacy paths must still reject traversal and NUL bytes."""
        old = dict(BASIC_CHAR)
        sprite = {"path": "smile.png"}
        sprite[field] = bad_path
        old["sprites"] = [sprite]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"})
            with _mock_dirs(tmp_path), pytest.raises(ValueError):
                file_util.import_character(str(z))

    def test_empty_prefix_drops_legacy_absolute_host_paths(self, tmp_path):
        """Characters without a prefix still must not keep host absolute paths."""
        old = dict(BASIC_CHAR)
        old["sprite_prefix"] = ""
        old["sprites"] = [
            {
                "path": "/opt/app/data/sprite/alice/smile.png",
                "voice_path": "C:\\somewhere\\data\\speech\\alice\\greet.wav",
                "voice_text": "hi",
            },
        ]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        sprite = result[0].sprites[0]
        assert sprite["path"] == "smile.png"
        assert sprite["voice_path"] == "greet.wav"

    def test_legacy_absolute_paths_follow_renamed_sprite_prefix(self, tmp_path):
        """Legacy paths are rebuilt under the conflict-resolved prefix."""
        old = dict(BASIC_CHAR)
        old["sprites"] = [
            {
                "path": "C:\\somewhere\\data\\sprite\\alice\\smile.png",
                "voice_path": "C:\\somewhere\\data\\speech\\alice\\greet.wav",
                "voice_text": "hi",
            },
        ]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                file_util.CHARACTERS_CONFIG_PATH.write_text(yaml.dump(
                    [{"name": "Bob", "color": "#000", "sprite_prefix": "alice"}],
                    allow_unicode=True,
                ), encoding="utf-8")
                result = file_util.import_character(str(z))

        c = result[0]
        assert c.sprite_prefix != "alice"
        assert Path(c.sprites[0]["path"]).parent.name == c.sprite_prefix
        assert Path(c.sprites[0]["voice_path"]).parent.name == c.sprite_prefix
        assert Path(c.sprites[0]["path"]).is_file()
        assert Path(c.sprites[0]["voice_path"]).is_file()

    def test_old_voice_from_voices_dir(self, tmp_path):
        """voice_path pointing to 'data/voices/...' (old upload_voice dir)."""
        old = dict(BASIC_CHAR)
        old["sprites"] = [
            {"path": "smile.png",
             "voice_path": "data/voices/alice/greet.wav", "voice_text": "hi"},
        ]
        with tempfile.TemporaryDirectory() as td:
            z = _make_export_zip(Path(td), old,
                                 sprites={"smile.png": "png"},
                                 speeches={"greet.wav": "wav"})
            with _mock_dirs(tmp_path):
                result = file_util.import_character(str(z))
        vp = result[0].sprites[0].get("voice_path")
        assert vp and Path(vp).is_file()
        # Should be restored to speech/ not voices/
        assert "speech" in str(vp).replace("\\", "/")


# ── Round-trip ──────────────────────────────────────────────────────────────

class TestRoundTrip:
    def test_export_then_import(self, tmp_path):
        """Export a character, then import it back; data must match."""
        from config.character_ops.legacy_config import CharacterConfig

        with _mock_dirs(tmp_path):
            # create real files under mocked dirs
            sm = file_util.SPRITE_DIR / "alice"
            sp = file_util.SPEECH_DIR / "alice"
            sm.mkdir(parents=True)
            sp.mkdir(parents=True)
            (sm / "smile.png").write_text("png1")
            (sm / "angry.png").write_text("png2")
            (sp / "greet.wav").write_text("wav1")

            cc = CharacterConfig.parse_dic(char_data=BASIC_CHAR)
            out = str(tmp_path / "roundtrip.char")
            file_util.export_character([cc], out, open_folder=False)

            # Import to same mocked destination
            result = file_util.import_character(out)

            c = result[0]
            assert c.name == "Alice"
            assert c.sprite_prefix == "alice"
            assert c.sprite_scale == 1.5
            assert len(c.sprites) == 2
            assert (file_util.SPRITE_DIR / "alice" / "smile.png").is_file()
            assert (file_util.SPEECH_DIR / "alice" / "greet.wav").is_file()
            vp = c.sprites[0].get("voice_path")
            assert vp and Path(vp).is_file()
