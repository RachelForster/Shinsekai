"""Unit tests for built-in avatar adapter default_states() auto-bootstrap detectors."""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import pytest

from core.media.avatar.l2d import Live2DAdapter
from core.media.avatar.mmd import MmdAdapter
from core.media.avatar.vrm import VrmAssetAdapter
from test.fixtures.pmx import pmx_bytes, pmx_sections


def _write_glb(path: Path, document: dict) -> Path:
    payload = json.dumps(document).encode("utf-8")
    payload += b" " * (-len(payload) % 4)
    path.write_bytes(
        struct.pack("<4sIIII", b"glTF", 2, 20 + len(payload), len(payload), 0x4E4F534A)
        + payload
    )
    return path


def _pmx_with_morphs(morph_entries: list[tuple[str, str, int]]) -> bytes:
    """Build a valid PMX 2.0 binary carrying custom morph names/english names/panels."""
    sections = pmx_sections()

    def text(value: str) -> bytes:
        encoded = value.encode("utf-8")
        return struct.pack("<i", len(encoded)) + encoded

    morph_payload = struct.pack("<i", len(morph_entries))
    for name, eng, panel in morph_entries:
        # kind=1 (vertex morph) with 1 zero offset referencing vertex 0.
        morph_payload += text(name) + text(eng) + bytes((panel, 1)) + struct.pack("<iBfff", 1, 0, 0.0, 0.0, 0.0)
    sections["morphs"] = morph_payload
    return b"".join(sections.values())


def test_l2d_default_states_extracts_expressions_and_motions_and_skips_empty_or_corrupt(tmp_path):
    adapter = Live2DAdapter()
    (tmp_path / "sample.moc3").write_text("moc", encoding="utf-8")
    (tmp_path / "tex.png").write_text("png", encoding="utf-8")
    model = tmp_path / "sample.model3.json"

    # Minimal package without Expressions/Motions returns empty tuple.
    model.write_text(json.dumps({"Version": 3, "FileReferences": {"Moc": "sample.moc3", "Textures": ["tex.png"]}}))
    assert adapter.default_states(model) == ()

    # Package with valid + duplicate + broken expressions/motions.
    (tmp_path / "exp").mkdir()
    (tmp_path / "mot").mkdir()
    (tmp_path / "exp/smile.exp3.json").write_text(json.dumps({"Parameters": []}), encoding="utf-8")
    (tmp_path / "exp/angry.exp3.json").write_text(json.dumps({"Parameters": []}), encoding="utf-8")
    (tmp_path / "exp/broken.exp3.json").write_text("{not json", encoding="utf-8")
    (tmp_path / "mot/idle_01.motion3.json").write_text(json.dumps({"Meta": {}}), encoding="utf-8")
    (tmp_path / "mot/wave.motion3.json").write_text(json.dumps({"Meta": {}}), encoding="utf-8")
    model.write_text(
        json.dumps(
            {
                "Version": 3,
                "FileReferences": {
                    "Moc": "sample.moc3",
                    "Textures": ["tex.png"],
                    "Expressions": [
                        {"Name": "Happy", "File": "exp/smile.exp3.json"},
                        {"Name": "Duplicate", "File": "exp/smile.exp3.json"},
                        {"File": "exp/angry.exp3.json"},
                        {"Name": "Broken", "File": "exp/broken.exp3.json"},
                    ],
                    "Motions": {
                        "Idle": [{"File": "mot/idle_01.motion3.json"}],
                        "TapBody": [{"File": "mot/wave.motion3.json"}],
                    },
                },
            }
        ),
        encoding="utf-8",
    )

    states = adapter.default_states(model)
    assert [item.tag_key or item.tag for item in states] == [
        "neutral",
        "Happy",
        "angry",
        "idle_01",
        "TapBody - wave",
    ]
    assert states[0].state == {"parameters": {}, "expressions": [], "motion": ""}
    assert states[1].state == {"parameters": {}, "expressions": ["exp/smile.exp3.json"], "motion": ""}
    assert states[4].state == {"parameters": {}, "expressions": [], "motion": "mot/wave.motion3.json"}
    for item in states:
        assert adapter.parse_state(model, item.state) == item.state


def test_vrm1_and_vrm0_default_states_generate_emotions_and_natural_arms_down(tmp_path):
    adapter = VrmAssetAdapter()

    # Minimal stub GLB with no bones/expressions returns empty tuple.
    stub = _write_glb(tmp_path / "stub.vrm", {"asset": {"version": "2.0"}, "extensions": {"VRMC_vrm": {}}})
    assert adapter.default_states(stub) == ()

    # VRM 1.0 with preset expressions and humanoid upper-arm bones.
    vrm1 = _write_glb(
        tmp_path / "vrm1.vrm",
        {
            "asset": {"version": "2.0"},
            "nodes": [{"name": "lArm"}, {"name": "rArm"}],
            "extensions": {
                "VRMC_vrm": {
                    "humanoid": {"humanBones": {"leftUpperArm": {"node": 0}, "rightUpperArm": {"node": 1}}},
                    "expressions": {
                        "preset": {"happy": {}, "angry": {}, "sad": {}, "relaxed": {}, "surprised": {}},
                    },
                }
            },
        },
    )
    states1 = adapter.default_states(vrm1)
    assert [item.tag_key for item in states1] == ["neutral", "happy", "angry", "sad", "relaxed", "surprised"]
    assert states1[0].state["expressions"] == {}
    assert math.isclose(states1[0].state["bones"]["leftUpperArm"][2], -math.sin(0.6))
    assert math.isclose(states1[0].state["bones"]["rightUpperArm"][2], math.sin(0.6))
    assert states1[1].state["expressions"] == {"happy": 1.0}
    for item in states1:
        assert adapter.parse_state(vrm1, item.state) == item.state

    # VRM 0.x maps joy/angry/sorrow/fun to VRM 1.0 runtime names and keeps exact case for custom Surprised.
    vrm0 = _write_glb(
        tmp_path / "vrm0.vrm",
        {
            "asset": {"version": "2.0"},
            "nodes": [{"name": "lArm"}],
            "extensions": {
                "VRM": {
                    "humanoid": {"humanBones": [{"bone": "leftUpperArm", "node": 0}, {"bone": "rightUpperArm", "node": 9}]},
                    "blendShapeMaster": {
                        "blendShapeGroups": [
                            {"name": "Joy", "presetName": "joy"},
                            {"name": "Sorrow", "presetName": "sorrow"},
                            {"name": "Fun", "presetName": "fun"},
                            {"name": "Surprised", "presetName": "unknown"},
                        ]
                    },
                }
            },
        },
    )
    states0 = adapter.default_states(vrm0)
    assert [item.tag_key for item in states0] == ["neutral", "happy", "sad", "relaxed", "surprised"]
    assert list(states0[0].state["bones"]) == ["leftUpperArm"]  # Out-of-bounds rightUpperArm node ignored.
    assert math.isclose(states0[0].state["bones"]["leftUpperArm"][2], math.sin(0.6))
    assert states0[1].state["expressions"] == {"happy": 1.0}
    assert states0[4].state["expressions"] == {"Surprised": 1.0}
    for item in states0:
        assert adapter.parse_state(vrm0, item.state) == item.state


@pytest.mark.parametrize(
    ("extensions", "left_arm_x"),
    [
        # VRM 1.0 models face +Z, so their left arm points to +X.
        (
            {
                "VRMC_vrm": {
                    "humanoid": {"humanBones": {"leftUpperArm": {"node": 0}, "rightUpperArm": {"node": 1}}},
                    "expressions": {"preset": {"happy": {}}},
                }
            },
            1,
        ),
        # VRM 0.x models face -Z, so their left arm points to -X.
        (
            {
                "VRM": {
                    "humanoid": {"humanBones": [{"bone": "leftUpperArm", "node": 0}, {"bone": "rightUpperArm", "node": 1}]},
                    "blendShapeMaster": {"blendShapeGroups": [{"name": "Joy", "presetName": "joy"}]},
                }
            },
            -1,
        ),
    ],
    ids=["vrm-1.0", "vrm-0.x"],
)
def test_vrm_starter_presets_lower_both_arms(tmp_path, extensions, left_arm_x):
    model = _write_glb(
        tmp_path / "model.vrm",
        {"asset": {"version": "2.0"}, "nodes": [{"name": "lArm"}, {"name": "rArm"}], "extensions": extensions},
    )
    states = VrmAssetAdapter().default_states(model)
    assert [item.tag_key for item in states] == ["neutral", "happy"]
    for item in states:
        for bone, arm_x in (("leftUpperArm", left_arm_x), ("rightUpperArm", -left_arm_x)):
            x, y, z, w = item.state["bones"][bone]
            assert (x, y) == (0.0, 0.0)
            # Height of the hand after turning the T-pose arm around Z.
            assert math.isclose(arm_x * 2 * z * w, -math.sin(1.2))


def test_mmd_default_states_matches_jp_en_emotion_morphs_and_mouth_blink_bindings(tmp_path):
    adapter = MmdAdapter()

    # Minimal and generic-morph PMX models without lip/eye/emotion morphs return empty tuple.
    minimal = tmp_path / "minimal.pmx"
    minimal.write_bytes(pmx_bytes())
    assert adapter.default_states(minimal) == ()

    rich = tmp_path / "rich.pmx"
    rich.write_bytes(pmx_bytes(rich=True))
    assert adapter.default_states(rich) == ()

    # Standard MMD PMX with Japanese & English morphs.
    expressive = tmp_path / "expressive.pmx"
    expressive.write_bytes(
        _pmx_with_morphs(
            [
                ("あ", "a", 3),
                ("まばたき", "blink", 2),
                ("笑い", "smile", 2),
                ("怒り", "angry", 1),
                ("困る", "troubled", 1),
                ("びっくり", "surprise", 2),
                ("照れ", "blush", 4),
                ("ウィンク", "wink", 2),
            ]
        )
    )
    states = adapter.default_states(expressive)
    assert [item.tag_key for item in states] == ["neutral", "happy", "angry", "sad", "surprised", "shy", "wink"]
    assert states[0].state["morphs"] == {}
    assert states[0].state["mouthMorph"] == "あ"
    assert states[0].state["blinkMorph"] == "まばたき"
    assert states[1].state["morphs"] == {"笑い": 1.0}
    assert states[4].state["morphs"] == {"びっくり": 1.0}
    for item in states:
        assert adapter.parse_state(expressive, item.state) == item.state


@pytest.mark.parametrize(
    ("morphs", "mouth", "blink"),
    [
        ([("口開", "", 3), ("あ", "a", 3), ("瞬き", "", 2), ("まばたき", "blink", 2)], "口開", "瞬き"),
        ([("ワ", "a", 3), ("あ", "", 3), ("ウィンク", "blink", 2), ("まばたき", "", 2)], "ワ", "ウィンク"),
        ([("い", "i", 3), ("あ", "a", 3), ("笑い", "smile", 2), ("まばたき", "blink", 2)], "あ", "まばたき"),
        ([("眉", "brow", 1), ("口角", "", 3), ("目", "", 2)], "口角", "目"),
    ],
    ids=["alias-order", "english-name", "name-before-panel", "panel-only"],
)
def test_mmd_mouth_and_blink_follow_the_players_file_order(tmp_path, morphs, mouth, blink):
    # Same rule as detectBindings in frontend/src/modules/character-visual/adapters/mmd/state.ts.
    model = tmp_path / "model.pmx"
    model.write_bytes(_pmx_with_morphs(morphs))
    states = MmdAdapter().default_states(model)
    assert states
    assert {(item.state["mouthMorph"], item.state["blinkMorph"]) for item in states} == {(mouth, blink)}


def test_mmd_emotions_keep_preferring_the_usual_morph_name(tmp_path):
    model = tmp_path / "model.pmx"
    model.write_bytes(_pmx_with_morphs([("あ", "a", 3), ("笑顔", "", 2), ("笑い", "", 2)]))
    states = MmdAdapter().default_states(model)
    # With no named blink morph the first eye morph is the blink, so it is not used as an emotion.
    assert states[0].state["blinkMorph"] == "笑顔"
    assert states[1].state["morphs"] == {"笑い": 1.0}

    model.write_bytes(_pmx_with_morphs([("あ", "a", 3), ("まばたき", "blink", 2), ("笑顔", "", 2), ("笑い", "", 2)]))
    assert MmdAdapter().default_states(model)[1].state["morphs"] == {"笑い": 1.0}
