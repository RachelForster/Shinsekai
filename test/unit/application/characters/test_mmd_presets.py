import base64
import json
import struct
from pathlib import Path
import pytest
from application.characters.management import CharacterOperation
from application.characters.model_files import model_file
from config.models import Character
from test.fixtures.pmx import pmx_bytes, pmx_sections
from test.fixtures.mmd_motion import vpd_bytes, vmd_bytes, vmd_exporter_bytes
from test.fixtures.model_assets import _mmd_batch, execute, harness, preset_persistence_harness


def test_external_mmd_preset_does_not_inherit_generated_resting_base(harness):
    _, use_case, body = _mmd_batch(harness)
    model = Path(body["model_path"])
    generated_motion = model.parent / "states" / "generated.vmd"
    generated_motion.parent.mkdir(parents=True, exist_ok=True)
    generated_motion.write_bytes(vmd_bytes())
    body["state"] = {**body["state"], "motion": "states/generated.vmd", "motionBase": "resting"}

    imported = execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **body)
    for sprite in imported["avatars"]["mmd"]["sprites"][1:]:
        value = json.loads(Path(sprite["path"]).read_text(encoding="utf-8"))
        assert "motionBase" not in value
        assert value["motion"] != "states/generated.vmd"
        assert value["camera"] == body["state"]["camera"]


@pytest.mark.parametrize("metadata", [None, "model-name", "interpolation-padding"])
def test_import_mixed_motion_batch_and_serve_managed_copies(harness, metadata):
    state, use_case, body = _mmd_batch(harness)
    if metadata:
        Path(body["source_paths"][1]).write_bytes(vmd_exporter_bytes(metadata=metadata))
    result = execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **body)
    bank = result["avatars"]["mmd"]
    assert len(bank["sprites"]) == 3
    assert bank["emotion_tags"] == "立绘 1：默认待机\n立绘 2：wave\n立绘 3：wave\n"
    model = Path(bank["model_path"])
    for sprite, source in zip(bank["sprites"][1:], body["source_paths"]):
        file = Path(sprite["path"])
        value = json.loads(file.read_text(encoding="utf-8"))
        assert value["camera"] == body["state"]["camera"]
        assert model_file(state, str(model), file.relative_to(model.parent).as_posix()) == file
        assert model_file(state, str(model), value["motion"]).read_bytes() == Path(source).read_bytes()
        Path(source).unlink()
        assert model_file(state, str(model), value["motion"]).is_file()
    # Subsequent batches append, preserving existing tags and voice metadata.
    character = state.config_manager.get_character_by_name("Haru")
    character.avatars["mmd"].sprites[1]["voice_text"] = "keep me"
    new_pose = model.parent / "again.vpd"
    new_pose.write_bytes(vpd_bytes())
    result = execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **{**body, "source_paths": [str(new_pose)]})
    assert len(result["avatars"]["mmd"]["sprites"]) == 4
    assert result["avatars"]["mmd"]["sprites"][1]["voice_text"] == "keep me"
    with pytest.raises(PermissionError):
        model_file(state, str(model), "again.vpd")


@pytest.mark.parametrize("failure", ["invalid", "active-interpolation", "incompatible", "persist", "stale"])
def test_motion_batch_is_atomic(harness, monkeypatch, failure):
    state, use_case, body = _mmd_batch(harness)
    before = state.config_manager.get_character_by_name("Haru").model_dump(mode="json")
    model = Path(body["model_path"])
    if failure == "invalid":
        Path(body["source_paths"][1]).write_bytes(b"broken")
    elif failure == "active-interpolation":
        motion = bytearray(vmd_bytes())
        motion[54 + 47 + 1] = 0xff
        Path(body["source_paths"][1]).write_bytes(motion)
    elif failure == "incompatible":
        Path(body["source_paths"][1]).write_bytes(vmd_bytes("another-rig"))
    elif failure == "persist":
        monkeypatch.setattr(state.config_manager, "save_characters_config", lambda: (_ for _ in ()).throw(OSError("disk full")))
    else:
        body["model_path"] = "stale.pmx"
    with pytest.raises((ValueError, OSError)):
        execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **body)
    assert state.config_manager.get_character_by_name("Haru").model_dump(mode="json") == before
    assert not list(model.parent.rglob("*.vpd")) and not list(model.parent.rglob("*.vmd"))
    assert not list(model.parent.rglob(".import-*"))


@pytest.mark.parametrize("paths", [[], "pose.vpd", ["file"] * 101])
def test_motion_batch_limits(harness, paths):
    state, use_case, body = _mmd_batch(harness)
    with pytest.raises(ValueError, match="100"):
        execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **{**body, "source_paths": paths})


def test_motion_batch_rejects_ungranted_inputs(harness, tmp_path_factory):
    state, use_case, body = _mmd_batch(harness)
    outside = tmp_path_factory.mktemp("ungranted") / "pose.vpd"
    outside.write_bytes(vpd_bytes())
    with pytest.raises(PermissionError):
        execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **{**body, "source_paths": [str(outside)]})
    assert not list(Path(body["model_path"]).parent.rglob("*.vpd"))


def test_motion_batch_does_not_overwrite_concurrent_character_edit(harness, monkeypatch):
    from core.media.avatar.mmd import MmdAdapter
    state, use_case, body = _mmd_batch(harness)
    original = MmdAdapter.import_state
    def prepare(adapter, *args):
        result = original(adapter, *args)
        state.config_manager.get_character_by_name("Haru").character_setting = "Edited while importing"
        return result
    monkeypatch.setattr(MmdAdapter, "import_state", prepare)
    with pytest.raises(ValueError, match="changed during"):
        execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **body)
    character = state.config_manager.get_character_by_name("Haru")
    assert character.character_setting == "Edited while importing"
    assert len(character.avatars["mmd"].sprites) == 1
    assert not list(Path(body["model_path"]).parent.rglob("*.vpd"))


def test_deleting_mmd_motion_preset_keeps_saved_replay_urls_readable(preset_persistence_harness):
    from urllib.parse import parse_qs, urlsplit

    from application.chat.history.replay_store import portable_urls
    from application.chat.presentation.character_visual import resolve_character_visual
    from frontend_bridge_core.resource_urls import BridgeResourceUrls

    state, use_case, body = _mmd_batch(preset_persistence_harness)
    bank = execute(use_case, CharacterOperation.IMPORT_MODEL_STATES, **body)["avatars"]["mmd"]
    idle, pose, motion = bank["sprites"]
    model = Path(bank["model_path"])
    motion_state = Path(motion["path"])
    original = motion_state.read_bytes()
    motion_path = json.loads(original)["motion"]
    character = state.config_manager.get_character_by_name("Haru")
    visual = resolve_character_visual(character, 2, BridgeResourceUrls("http://127.0.0.1:8787"))
    frame = portable_urls(visual.snapshot_fields())

    result = execute(
        use_case, CharacterOperation.DELETE_MODEL_STATES, name=body["name"],
        avatar_type="mmd", model_path=str(model), states=[{"sprite_index": 2, "path": str(motion_state)}],
    )

    assert result["avatars"]["mmd"]["sprites"] == [idle, pose]
    query = parse_qs(urlsplit(frame["path"]).query)
    assert model_file(state, query["model_path"][0], query["path"][0]).read_bytes() == original
    assert model_file(state, str(model), motion_path).read_bytes() == Path(body["source_paths"][1]).read_bytes()
    assert model_file(state, str(model), Path(pose["path"]).relative_to(model.parent).as_posix()).is_file()
    (model.parent / motion_path).write_bytes(b"changed since recording")
    with pytest.raises(PermissionError):
        model_file(state, str(model), motion_path)
    with pytest.raises(PermissionError):
        model_file(state, str(model), query["path"][0])


def test_pmx_import_state_and_protected_texture_route(harness):
    state, use_case, entry = harness
    texture = entry.parent / "TEX" / "face.png"
    texture.parent.mkdir()
    texture.write_bytes(b"texture")
    model_entry = entry.parent / "model.pmx"
    model_entry.write_bytes(pmx_bytes(r"TEX\face.png"))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(model_entry))
    model = imported["avatars"]["mmd"]["model_path"]
    assert imported["avatar_type"] == "mmd"
    idle_path = Path(imported["avatars"]["mmd"]["sprites"][0]["path"])
    assert idle_path.name == "default-idle.json"
    assert imported["avatars"]["mmd"]["emotion_tags"] == "立绘 1：默认待机\n"
    idle_state = json.loads(model_file(state, model, idle_path.relative_to(Path(model).parent).as_posix()).read_text(encoding="utf-8"))
    assert idle_state["morphs"] == {} and "motion" not in idle_state
    from application.chat.presentation.initial_sprite import initial_sprite_path_for_characters
    assert initial_sprite_path_for_characters(state.config_manager, "", ["Haru"]) == str(idle_path)
    assert model_file(state, model, "TEX/face.png").read_bytes() == b"texture"
    with pytest.raises(PermissionError):
        model_file(state, model, "sample.moc3")
    camera = {"yaw": 25, "pitch": -5, "zoom": 1.5, "panX": 0.1, "panY": 0}
    saved = execute(use_case, CharacterOperation.SAVE_MODEL_STATE, name="Haru", avatar_type="mmd", model_path=model,
                    sprite_index=-1, path="", state={"morphs": {"笑顔": 0.5}, "mouthMorph": "あ", "blinkMorph": "まばたき", "camera": camera}, tags="happy")
    state_path = Path(saved["avatars"]["mmd"]["sprites"][1]["path"])
    restored = json.loads(model_file(state, model, state_path.relative_to(Path(model).parent).as_posix()).read_text(encoding="utf-8"))
    assert restored["morphs"] == {"笑顔": 0.5}
    assert restored["camera"] == camera


@pytest.mark.parametrize(("controls", "bindings"), [
    ([("CategoryLip", "", 3), ("MouthAlias", "MOUTH OPEN", 4),
      ("CategoryEye", "", 2), ("Blink", "", 4)], ("MouthAlias", "Blink")),
    ([("CustomLip", "", 3), ("CustomEye", "", 2)], ("CustomLip", "CustomEye")),
    ([("Repeated", "", 4), ("Repeated", "mouth open", 3),
      ("CustomEye", "", 2)], ("", "CustomEye")),
    ([("", "MOUTH OPEN", 4), ("CustomLip", "", 3),
      ("CustomEye", "", 2)], ("", "CustomEye")),
])
def test_pmx_default_idle_matches_renderer_morph_bindings(harness, controls, bindings):
    _, use_case, entry = harness
    def label(value):
        data = value.encode("utf-8")
        return struct.pack("<i", len(data)) + data

    sections = pmx_sections()
    sections["morphs"] = struct.pack("<i", len(controls)) + b"".join(
        label(name) + label(english) + bytes((category, 1)) + struct.pack("<i", 0)
        for name, english, category in controls
    )
    source = entry.parent / "bindings.pmx"
    source.write_bytes(b"".join(sections.values()))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL,
                       name="Haru", avatar_type="mmd", source_path=str(source))
    idle_path = Path(imported["avatars"]["mmd"]["sprites"][0]["path"])
    idle = json.loads(idle_path.read_text(encoding="utf-8"))
    assert (idle["mouthMorph"], idle["blinkMorph"]) == bindings


def test_generated_mmd_motion_is_temporary_until_explicit_save(preset_persistence_harness, monkeypatch):
    from application.characters import generate_mmd_motion
    from core.media.avatar.mmd_generated_motion import MotionPlan
    from core.media.avatar.mmd_motion import inspect_motion

    state, use_case, entry = preset_persistence_harness
    source = entry.parent / "model.pmx"
    source.write_bytes(pmx_bytes(rich=True))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(source))
    model = Path(imported["avatars"]["mmd"]["model_path"])
    # This test covers the preview/save boundary for a legacy gesture-only plan.
    monkeypatch.setattr(generate_mmd_motion, "_local_plan",
                        lambda prompt, actions, expressions: MotionPlan("nod", .5, 60))
    preview = execute(use_case, CharacterOperation.PREVIEW_MMD_MOTION,
                      name="Haru", model_path=str(model), prompt="nod gently")
    assert preview["plan"] == {"action": "nod", "intensity": .5, "duration_frames": 60}
    assert len(state.config_manager.get_character_by_name("Haru").avatars["mmd"].sprites) == 1
    assert not list(model.parent.rglob("*.vmd"))

    base = {"morphs": {}, "mouthMorph": "", "blinkMorph": ""}
    saved = execute(use_case, CharacterOperation.SAVE_MMD_MOTION,
                    name="Haru", model_path=str(model), plan=preview["plan"], state=base, tag="greeting")
    bank = saved["avatars"]["mmd"]
    assert len(bank["sprites"]) == 2
    state_file = Path(bank["sprites"][1]["path"])
    value = json.loads(state_file.read_text(encoding="utf-8"))
    assert value["motionBase"] == "resting"
    motion = model.parent / value["motion"]
    assert motion.is_file()
    assert inspect_motion(motion).bones == {"head"}
    assert model_file(state, str(model), value["motion"]) == motion


def test_generated_wave_and_smile_previews_and_saves_both_tracks(harness, monkeypatch):
    from application.characters import generate_mmd_motion
    from core.media.avatar.mmd_motion import inspect_motion

    state, use_case, entry = harness
    def label(value):
        data = value.encode("utf-8")
        return struct.pack("<i", len(data)) + data

    skeleton = (
        ("root", (0, 0, 0), -1), ("左腕", (-1, 2, 0), 0),
        ("左ひじ", (-3, 2, 0), 1), ("右腕", (1, 2, 0), 0),
        ("右ひじ", (3, 2, 0), 3), ("頭", (0, 3, 0), 0),
    )
    sections = pmx_sections()
    sections["bones"] = struct.pack("<i", len(skeleton)) + b"".join(
        label(name) + label("") + struct.pack("<3fbiH3f", *position, parent, 0, 2, 0, 1, 0)
        for name, position, parent in skeleton
    )
    sections["morphs"] = (struct.pack("<i", 1) + label("笑い") + label("")
                           + b"\x04\x01" + struct.pack("<iB3f", 1, 0, 0, 0, 0))
    source = entry.parent / "wave-smile.pmx"
    source.write_bytes(b"".join(sections.values()))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL,
                       name="Haru", avatar_type="mmd", source_path=str(source))
    model = Path(imported["avatars"]["mmd"]["model_path"])
    monkeypatch.setattr(generate_mmd_motion, "_plan_from_prompt",
                        lambda *args: pytest.fail("recognized compound prompt must stay local"))
    preview = execute(use_case, CharacterOperation.PREVIEW_MMD_MOTION,
                      name="Haru", model_path=str(model), prompt="挥手告别，微笑")
    assert preview["plan"] == {"action": "wave", "intensity": .8, "duration_frames": 60,
                               "expression": "smile"}
    assert not list(model.parent.rglob("*.vmd"))
    temporary = entry.parent / "preview-wave-smile.vmd"
    temporary.write_bytes(base64.b64decode(preview["vmd_base64"]))
    targets = inspect_motion(temporary)
    assert {"右腕", "右ひじ"} <= targets.bones
    assert "笑い" in targets.morphs

    character = state.config_manager.get_character_by_name("Haru")
    character.character_setting = "changed after preview"
    with pytest.raises(ValueError, match="Character setting changed"):
        execute(use_case, CharacterOperation.SAVE_MMD_MOTION,
                name="Haru", model_path=str(model), plan=preview["plan"],
                setting_digest=preview["setting_digest"],
                state={"morphs": {}, "mouthMorph": "", "blinkMorph": ""}, tag="挥手告别，微笑")
    assert not list(model.parent.rglob("*.vmd"))
    character.character_setting = ""
    saved = execute(use_case, CharacterOperation.SAVE_MMD_MOTION,
                    name="Haru", model_path=str(model), plan=preview["plan"],
                    setting_digest=preview["setting_digest"],
                    state={"morphs": {}, "mouthMorph": "", "blinkMorph": ""}, tag="挥手告别，微笑")
    initial = imported["avatars"]["mmd"]["sprites"]
    assert len(initial) == 2
    assert json.loads(Path(initial[0]["path"]).read_text(encoding="utf-8"))["morphs"] == {}
    assert json.loads(Path(initial[1]["path"]).read_text(encoding="utf-8"))["morphs"] == {"笑い": 1.0}
    sprites = saved["avatars"]["mmd"]["sprites"]
    assert len(sprites) == 3 and sprites[:2] == initial
    state_file = Path(sprites[2]["path"])
    value = json.loads(state_file.read_text(encoding="utf-8"))
    saved_targets = inspect_motion(model.parent / value["motion"])
    assert {"右腕", "右ひじ"} <= saved_targets.bones
    assert "笑い" in saved_targets.morphs


def test_prompt_emotion_motion_saves_hand_tracks_and_rejects_stale_setting(harness):
    from core.media.avatar.mmd_motion import inspect_motion

    state, use_case, entry = harness
    def label(value):
        data = value.encode("utf-8")
        return struct.pack("<i", len(data)) + data

    skeleton = (
        ("root", (0, 0, 0), -1), ("左腕", (-1, 2, 0), 0),
        ("左ひじ", (-3, 2, 0), 1), ("左手首", (-4, 2, 0), 2),
        ("左人指１", (-4.5, 2, 0), 3), ("右腕", (1, 2, 0), 0),
        ("右ひじ", (3, 2, 0), 5), ("右手首", (4, 2, 0), 6),
        ("右人指１", (4.5, 2, 0), 7), ("頭", (0, 3, 0), 0),
    )
    sections = pmx_sections()
    sections["bones"] = struct.pack("<i", len(skeleton)) + b"".join(
        label(name) + label("") + struct.pack("<3fbiH3f", *position, parent, 0, 2, 0, 1, 0)
        for name, position, parent in skeleton
    )
    sections["morphs"] = (struct.pack("<i", 1) + label("mouth_anger") + label("")
                           + b"\x04\x01" + struct.pack("<iB3f", 1, 0, 0, 0, 0))
    source = entry.parent / "model.pmx"
    source.write_bytes(b"".join(sections.values()))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(source))
    model = Path(imported["avatars"]["mmd"]["model_path"])
    character = state.config_manager.get_character_by_name("Haru")
    character.character_setting = "冷静而克制"
    preview = execute(use_case, CharacterOperation.PREVIEW_MMD_MOTION,
                      name="Haru", model_path=str(model), prompt="生气地握拳")
    assert preview["plan"] == {"action": "anger", "intensity": .8, "duration_frames": 90}
    assert len(character.avatars["mmd"].sprites) == 1
    assert not list(model.parent.rglob("*.vmd"))

    base = {"morphs": {}, "mouthMorph": "", "blinkMorph": ""}
    body = dict(name="Haru", model_path=str(model), plan=preview["plan"],
                setting_digest=preview["setting_digest"], state=base, tag="生气地握拳")
    character.character_setting = "改过的人物设定"
    with pytest.raises(ValueError, match="Character setting changed"):
        execute(use_case, CharacterOperation.SAVE_MMD_MOTION, **body)
    assert len(character.avatars["mmd"].sprites) == 1
    assert not list(model.parent.rglob("*.vmd"))

    character.character_setting = "冷静而克制"
    saved = execute(use_case, CharacterOperation.SAVE_MMD_MOTION, **body)
    bank = saved["avatars"]["mmd"]
    assert len(bank["sprites"]) == 2
    value = json.loads(Path(bank["sprites"][1]["path"]).read_text(encoding="utf-8"))
    assert value["motionBase"] == "resting"
    motion = model.parent / value["motion"]
    assert motion.is_file()
    bones = inspect_motion(motion).bones
    assert {"左腕", "右腕", "左手首", "右手首", "左人指１", "右人指１"} <= bones
    assert model_file(state, str(model), value["motion"]) == motion


@pytest.mark.parametrize("changes", [
    {"model_path": "stale.pmx"},
    {"plan": {"action": "dance", "intensity": .5, "duration_frames": 60}},
    {"state": {"morphs": {}, "mouthMorph": "", "blinkMorph": "", "motion": "other.vmd"}},
    {"tag": "bad\ntag"},
])
def test_invalid_generated_mmd_motion_never_publishes(harness, changes):
    state, use_case, entry = harness
    source = entry.parent / "model.pmx"
    source.write_bytes(pmx_bytes())
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(source))
    model = Path(imported["avatars"]["mmd"]["model_path"])
    body = dict(name="Haru", model_path=str(model),
                plan={"action": "nod", "intensity": .5, "duration_frames": 60},
                state={"morphs": {}, "mouthMorph": "", "blinkMorph": ""}, tag="nod")
    with pytest.raises(ValueError):
        execute(use_case, CharacterOperation.SAVE_MMD_MOTION, **{**body, **changes})
    assert len(state.config_manager.get_character_by_name("Haru").avatars["mmd"].sprites) == 1
    assert not list(model.parent.rglob("*.vmd"))


def test_generated_mmd_motion_rolls_back_if_config_save_fails(harness, monkeypatch):
    state, use_case, entry = harness
    source = entry.parent / "model.pmx"
    source.write_bytes(pmx_bytes(rich=True))
    imported = execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(source))
    model = Path(imported["avatars"]["mmd"]["model_path"])
    monkeypatch.setattr(state.config_manager, "save_characters_config",
                        lambda: (_ for _ in ()).throw(OSError("disk full")))
    with pytest.raises(OSError, match="disk full"):
        execute(use_case, CharacterOperation.SAVE_MMD_MOTION,
                name="Haru", model_path=str(model),
                plan={"action": "nod", "intensity": .5, "duration_frames": 60},
                state={"morphs": {}, "mouthMorph": "", "blinkMorph": ""}, tag="nod")
    assert len(state.config_manager.get_character_by_name("Haru").avatars["mmd"].sprites) == 1
    assert not list(model.parent.rglob("*.vmd"))
    assert not list(model.parent.rglob(".batch-*"))


@pytest.mark.parametrize("staged", [False, True])
@pytest.mark.parametrize("invalid", ["truncated", "empty"])
def test_invalid_pmx_never_replaces_bank_or_leaves_managed_files(harness, monkeypatch, staged, invalid):
    from application.characters import model_assets

    state, use_case, entry = harness
    execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="l2d", source_path=str(entry))
    before = state.config_manager.get_character_by_name("Haru").model_dump(mode="json")
    root = Path(state.project_root_dir)
    persisted = (root / "characters.json").read_bytes()
    managed = root / "data" / "sprite" / "haru" / "avatars"
    files_before = {path for path in managed.rglob("*") if path.is_file()}
    sections = pmx_sections()
    broken = (b"".join(sections[key] for key in ("header", "vertices", "faces", "textures"))
              if invalid == "truncated" else pmx_bytes(vertex_count=0))
    source = entry.parent / "model.pmx"
    source.write_bytes(pmx_bytes() if staged else broken)
    if staged:
        original_copy = model_assets.shutil.copy2

        def corrupt_staged_copy(src, dst):
            result = original_copy(src, dst)
            if Path(src) == source:
                Path(dst).write_bytes(broken)
            return result

        monkeypatch.setattr(model_assets.shutil, "copy2", corrupt_staged_copy)
    with pytest.raises(ValueError):
        execute(use_case, CharacterOperation.IMPORT_MODEL, name="Haru", avatar_type="mmd", source_path=str(source))
    assert state.config_manager.get_character_by_name("Haru").model_dump(mode="json") == before
    assert (root / "characters.json").read_bytes() == persisted
    assert {path for path in managed.rglob("*") if path.is_file()} == files_before
    assert not list(managed.rglob(".import-*"))
