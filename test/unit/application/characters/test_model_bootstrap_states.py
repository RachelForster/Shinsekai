"""Application-level tests for automatic preset bootstrap on model import and one-click regeneration."""

from __future__ import annotations

import json
import struct
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.characters.management import CharacterOperation, CharacterRequest, CharacterUseCase
from application.characters.model_files import model_file
from config.character_ops.manager import CharacterManager
from config.models import Character
from core.media.asset_tags import tag_contents
from core.media.avatar.registry import configure_builtin_formats
from test.fixtures.pmx import pmx_sections


def _execute(use_case: CharacterUseCase, operation: CharacterOperation, **body):
    return use_case.execute(CharacterRequest(operation, body))


def _make_harness(tmp_path: Path, ui_language: str = "zh_CN"):
    configure_builtin_formats()
    character = Character(name="Haru", color="#fff", sprite_prefix="haru")

    class Config:
        config = SimpleNamespace(
            characters=[character],
            system_config=SimpleNamespace(ui_language=ui_language),
        )

        def get_character_by_name(self, name):
            return next((c for c in self.config.characters if c.name == name), None)

        def save_characters_config(self):
            (tmp_path / "characters.json").write_text(
                json.dumps([c.model_dump(mode="json") for c in self.config.characters]),
                encoding="utf-8",
            )

        def reload(self):
            self.config.characters = [
                Character.model_validate(c)
                for c in json.loads((tmp_path / "characters.json").read_text(encoding="utf-8"))
            ]

    cfg = Config()
    manager = CharacterManager.__new__(CharacterManager)
    manager._config_manager = cfg
    state = SimpleNamespace(config_manager=cfg, character_manager=manager, project_root_dir=str(tmp_path))
    return state, CharacterUseCase(state)


def _write_vrm1(path: Path) -> Path:
    doc = {
        "asset": {"version": "2.0"},
        "nodes": [{"name": "leftUpperArm"}, {"name": "rightUpperArm"}],
        "extensions": {
            "VRMC_vrm": {
                "humanoid": {"humanBones": {"leftUpperArm": {"node": 0}, "rightUpperArm": {"node": 1}}},
                "expressions": {"preset": {"happy": {}, "angry": {}, "sad": {}}},
            }
        },
    }
    payload = json.dumps(doc).encode("utf-8")
    payload += b" " * (-len(payload) % 4)
    path.write_bytes(
        struct.pack("<4sIIII", b"glTF", 2, 20 + len(payload), len(payload), 0x4E4F534A) + payload
    )
    return path


def _write_expressive_pmx(path: Path) -> Path:
    sections = pmx_sections()

    def text(value: str) -> bytes:
        encoded = value.encode("utf-8")
        return struct.pack("<i", len(encoded)) + encoded

    morphs = [("あ", "a", 3), ("まばたき", "blink", 2), ("笑い", "smile", 2), ("怒り", "angry", 1)]
    payload = struct.pack("<i", len(morphs))
    for name, eng, panel in morphs:
        payload += text(name) + text(eng) + bytes((panel, 1)) + struct.pack("<iBfff", 1, 0, 0.0, 0.0, 0.0)
    sections["morphs"] = payload
    path.write_bytes(b"".join(sections.values()))
    return path


def test_import_model_auto_bootstraps_vrm_and_authorizes_indexed_states(tmp_path):
    state, use_case = _make_harness(tmp_path, ui_language="en")
    source = _write_vrm1(tmp_path / "avatar.vrm")

    result = _execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="vrm", source_path=str(source))
    bank = result["avatars"]["vrm"]
    model = Path(bank["model_path"])
    assert len(bank["sprites"]) == 4
    assert tag_contents(bank["emotion_tags"], 4) == ["Default", "Happy", "Angry", "Sad"]
    for sprite in bank["sprites"]:
        saved = Path(sprite["path"])
        rel = saved.relative_to(model.parent).as_posix()
        assert model_file(state, str(model), rel) == saved
        parsed = json.loads(saved.read_text(encoding="utf-8"))
        assert "leftUpperArm" in parsed["bones"] and "rightUpperArm" in parsed["bones"]


def test_import_model_auto_bootstraps_l2d_and_mmd_with_zh_tags_and_opt_out(tmp_path):
    state, use_case = _make_harness(tmp_path, ui_language="zh_CN")

    # Live2D with built-in expression + motion.
    l2d_dir = tmp_path / "l2d_src"
    l2d_dir.mkdir()
    (l2d_dir / "hero.moc3").write_text("moc", encoding="utf-8")
    (l2d_dir / "tex.png").write_text("png", encoding="utf-8")
    (l2d_dir / "smile.exp3.json").write_text(json.dumps({"Parameters": []}), encoding="utf-8")
    (l2d_dir / "wave.motion3.json").write_text(json.dumps({"Meta": {}}), encoding="utf-8")
    l2d_entry = l2d_dir / "hero.model3.json"
    l2d_entry.write_text(
        json.dumps(
            {
                "Version": 3,
                "FileReferences": {
                    "Moc": "hero.moc3",
                    "Textures": ["tex.png"],
                    "Expressions": [{"Name": "微笑", "File": "smile.exp3.json"}],
                    "Motions": {"Greet": [{"File": "wave.motion3.json"}]},
                },
            }
        ),
        encoding="utf-8",
    )
    l2d_result = _execute(
        use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="l2d", source_path=str(l2d_entry)
    )
    l2d_bank = l2d_result["avatars"]["l2d"]
    assert tag_contents(l2d_bank["emotion_tags"], len(l2d_bank["sprites"])) == ["默认", "微笑", "Greet - wave"]
    l2d_model = Path(l2d_bank["model_path"])
    assert model_file(state, str(l2d_model), "smile.exp3.json").is_file()
    assert model_file(state, str(l2d_model), "wave.motion3.json").is_file()

    # MMD with auto_presets=False skips bootstrap; explicit bootstrap adds localized presets.
    pmx_entry = _write_expressive_pmx(tmp_path / "hero.pmx")
    mmd_empty = _execute(
        use_case,
        CharacterOperation.IMPORT_MODEL,
        name="Haru",
        avatar_type="mmd",
        source_path=str(pmx_entry),
        auto_presets=False,
    )
    assert mmd_empty["avatars"]["mmd"]["sprites"] == []

    mmd_boot = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="mmd",
        model_path=mmd_empty["avatars"]["mmd"]["model_path"],
    )
    mmd_bank = mmd_boot["avatars"]["mmd"]
    assert tag_contents(mmd_bank["emotion_tags"], len(mmd_bank["sprites"])) == ["默认", "开心", "生气"]


def test_bootstrap_model_states_deduplicates_accepts_fallback_and_rolls_back_on_error(tmp_path, monkeypatch):
    state, use_case = _make_harness(tmp_path, ui_language="zh_CN")

    # VRM model: delete one preset, then re-bootstrap -> only the missing preset is appended.
    vrm_src = _write_vrm1(tmp_path / "avatar.vrm")
    imported = _execute(
        use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="vrm", source_path=str(vrm_src)
    )
    vrm_bank = imported["avatars"]["vrm"]
    model_path = vrm_bank["model_path"]
    removed = vrm_bank["sprites"][1]  # Happy
    after_delete = _execute(
        use_case,
        CharacterOperation.DELETE_MODEL_STATES,
        name="Haru",
        avatar_type="vrm",
        model_path=model_path,
        states=[{"sprite_index": 1, "path": removed["path"]}],
    )
    assert tag_contents(after_delete["avatars"]["vrm"]["emotion_tags"], 3) == ["默认", "生气", "悲伤"]

    restored = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="vrm",
        model_path=model_path,
    )
    assert tag_contents(restored["avatars"]["vrm"]["emotion_tags"], 4) == ["默认", "生气", "悲伤", "开心"]

    # Calling bootstrap again is a no-op (no duplicate presets created).
    again = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="vrm",
        model_path=model_path,
    )
    assert len(again["avatars"]["vrm"]["sprites"]) == 4

    # Parameter-only Live2D model uses validated fallback_states and rolls back on save failure.
    l2d_dir = tmp_path / "param_only"
    l2d_dir.mkdir()
    (l2d_dir / "rig.moc3").write_text("moc", encoding="utf-8")
    (l2d_dir / "tex.png").write_text("png", encoding="utf-8")
    l2d_entry = l2d_dir / "rig.model3.json"
    l2d_entry.write_text(
        json.dumps({"Version": 3, "FileReferences": {"Moc": "rig.moc3", "Textures": ["tex.png"]}}),
        encoding="utf-8",
    )
    l2d_imported = _execute(
        use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="l2d", source_path=str(l2d_entry)
    )
    l2d_model = Path(l2d_imported["avatars"]["l2d"]["model_path"])
    assert l2d_imported["avatars"]["l2d"]["sprites"] == []

    fallback = [
        {"tag_key": "neutral", "state": {"parameters": {}, "expressions": [], "motion": ""}},
        {"tag_key": "happy", "state": {"parameters": {"ParamMouthForm": 1.0}, "expressions": [], "motion": ""}},
    ]
    # Simulated persistence failure rolls back newly written state files cleanly.
    with monkeypatch.context() as patch:
        patch.setattr(
            state.config_manager,
            "save_characters_config",
            lambda: (_ for _ in ()).throw(OSError("disk full")),
        )
        with pytest.raises(OSError, match="disk full"):
            _execute(
                use_case,
                CharacterOperation.BOOTSTRAP_MODEL_STATES,
                name="Haru",
                avatar_type="l2d",
                model_path=str(l2d_model),
                fallback_states=fallback,
            )
    assert not list((l2d_model.parent / "states").glob("*.json")) if (l2d_model.parent / "states").exists() else True

    # Valid fallback succeeds and authorizes generated states.
    l2d_boot = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="l2d",
        model_path=str(l2d_model),
        fallback_states=fallback,
    )
    assert tag_contents(l2d_boot["avatars"]["l2d"]["emotion_tags"], 2) == ["默认", "开心"]
    for sprite in l2d_boot["avatars"]["l2d"]["sprites"]:
        saved = Path(sprite["path"])
        assert model_file(state, str(l2d_model), saved.relative_to(l2d_model.parent).as_posix()) == saved

    # Invalid fallback state payload is rejected by adapter.parse_state.
    with pytest.raises(ValueError):
        _execute(
            use_case,
            CharacterOperation.BOOTSTRAP_MODEL_STATES,
            name="Haru",
            avatar_type="l2d",
            model_path=str(l2d_model),
            fallback_states=[
                {"tag": "bad", "state": {"parameters": {"ParamX": float("nan")}, "expressions": [], "motion": ""}}
            ],
        )


def test_bootstrap_rejects_tag_key_line_breaks_and_publishes_durably(tmp_path, monkeypatch):
    from core.media.avatar.state_dependencies import index_path

    state, use_case = _make_harness(tmp_path, ui_language="en")
    l2d_dir = tmp_path / "param_only_durable"
    l2d_dir.mkdir()
    (l2d_dir / "rig.moc3").write_text("moc", encoding="utf-8")
    (l2d_dir / "tex.png").write_text("png", encoding="utf-8")
    l2d_entry = l2d_dir / "rig.model3.json"
    l2d_entry.write_text(
        json.dumps({"Version": 3, "FileReferences": {"Moc": "rig.moc3", "Textures": ["tex.png"]}}),
        encoding="utf-8",
    )
    imported = _execute(
        use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="l2d", source_path=str(l2d_entry)
    )
    l2d_model = Path(imported["avatars"]["l2d"]["model_path"])

    # Any line separator or non-catalog key in tag_key must be rejected so tag records stay intact.
    for bad_key in ("neutral\nSprite 2: injected", "happy\r\nangry", "sad\u2028bad", "bad key"):
        with pytest.raises(ValueError, match="Invalid fallback preset tag"):
            _execute(
                use_case,
                CharacterOperation.BOOTSTRAP_MODEL_STATES,
                name="Haru",
                avatar_type="l2d",
                model_path=str(l2d_model),
                fallback_states=[
                    {"tag_key": bad_key, "state": {"parameters": {}, "expressions": [], "motion": ""}}
                ],
            )

    # Durable rename is used for both state JSON and dependency index, and batch rolls back on index error.
    renames: list[Path] = []
    from core.media.avatar import state_dependencies as state_deps

    real_rename = state_deps.durable_rename

    def record_rename(src: Path, dst: Path, *, replace: bool = False) -> None:
        renames.append(dst)
        real_rename(src, dst, replace=replace)

    monkeypatch.setattr(state_deps, "durable_rename", record_rename)

    fallback = [{"tag_key": "neutral", "state": {"parameters": {}, "expressions": [], "motion": ""}}]
    booted = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="l2d",
        model_path=str(l2d_model),
        fallback_states=fallback,
    )
    saved = Path(booted["avatars"]["l2d"]["sprites"][0]["path"])
    assert saved in renames
    assert index_path(saved) in renames
    assert not list((l2d_model.parent / "states").glob(".batch-*/*.tmp"))

    # If an existing state's dependency index becomes corrupt/missing, deduplication ignores it so regeneration self-heals.
    index_path(saved).unlink()
    healed = _execute(
        use_case,
        CharacterOperation.BOOTSTRAP_MODEL_STATES,
        name="Haru",
        avatar_type="l2d",
        model_path=str(l2d_model),
        fallback_states=fallback,
    )
    assert len(healed["avatars"]["l2d"]["sprites"]) == 2
    repaired = Path(healed["avatars"]["l2d"]["sprites"][1]["path"])
    assert model_file(state, str(l2d_model), repaired.relative_to(l2d_model.parent).as_posix()) == repaired
