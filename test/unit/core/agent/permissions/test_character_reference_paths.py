"""Which file references a character save stores (``characters.save``)."""

from __future__ import annotations

from config.character_ops.profile import _PROTECTED_PROFILE_FIELDS
from config.models import Character, ModelSprites, Sprite
from core.agent.permissions.character_reference_paths import (
    AVATAR_FIELDS,
    AVATAR_SPRITE_FIELDS,
    CHARACTER_SAVE,
    REFERENCE_FIELDS,
    character_references,
)
from core.agent.permissions.tool_effect_declarations import HOST_TOOL_EFFECTS
from frontend_bridge_core.transport.agent_http_tools import WRITE_APIS

WRITE = "shinsekai.bridge.write"


def _refs(body):
    return character_references(WRITE, {"operation": "characters.save", "body": body})


def _path_fields(model) -> set[str]:
    return {name for name in model.model_fields if "path" in name}


def test_the_declared_fields_are_every_path_a_save_stores():
    stored = {name for name in Character.model_fields if name not in _PROTECTED_PROFILE_FIELDS}
    assert set(REFERENCE_FIELDS) == _path_fields(Character) & stored
    assert "avatars" in stored and "avatars" not in REFERENCE_FIELDS
    assert set(AVATAR_FIELDS) == _path_fields(ModelSprites)
    assert set(AVATAR_SPRITE_FIELDS) == _path_fields(Sprite)
    # Paths of these fields are kept from the stored character, never from the patch.
    assert {"sprites", "voice_references", "sprite_transitions", "avatar_state_history"} <= set(
        _PROTECTED_PROFILE_FIELDS
    )
    assert CHARACTER_SAVE[1] in WRITE_APIS and CHARACTER_SAVE[1] in HOST_TOOL_EFFECTS[WRITE].operations


def test_references_are_read_from_the_character_in_order():
    character = {
        "name": "Mika",
        "refer_audio_path": "  data/speech/Mika/ref.wav ",
        "gpt_model_path": "",
        "sovits_model_path": None,
        "avatars": {
            "l2d": {
                "model_path": "D:/models/m.model3.json",
                "sprites": [{"path": "a.json", "voice_path": None}, {"path": "D:/x.wav"}],
            },
            "vrm": None,
        },
        # Protected: the save keeps the stored sprites, so these are not stored.
        "sprites": [{"path": "C:/elsewhere.png"}],
        "voice_references": [{"path": "C:/elsewhere.wav"}],
    }
    assert _refs({"character": character, "originalName": "Mika"}) == (
        "data/speech/Mika/ref.wav",
        "D:/models/m.model3.json",
        "a.json",
        "D:/x.wav",
    )


def test_a_body_without_character_is_the_character():
    assert _refs({"name": "Mika", "refer_audio_path": "a.wav"}) == ("a.wav",)
    assert _refs({"name": "Mika", "refer_audio_path": "a.wav", "gpt_model_path": "a.wav"}) == (
        "a.wav",
    )


def test_a_reference_that_is_not_text_cannot_be_checked():
    assert _refs({"character": None}) is None
    assert _refs({"character": "Mika"}) is None
    assert _refs({"character": {"refer_audio_path": 3}}) is None
    assert _refs({"character": {"avatars": ["l2d"]}}) is None
    assert _refs({"character": {"avatars": {"l2d": "m.json"}}}) is None
    assert _refs({"character": {"avatars": {"l2d": {"sprites": {"path": "a"}}}}}) is None
    assert _refs({"character": {"avatars": {"l2d": {"sprites": ["a.json"]}}}}) is None


def test_other_calls_store_no_reference():
    assert _refs({"character": {"name": "Mika"}}) == ()
    assert _refs(None) == ()
    other = {"operation": "characters.sprites.import", "body": {"refer_audio_path": "a.wav"}}
    assert character_references(WRITE, other) == ()
    assert character_references("shinsekai.bridge.read", {"operation": "characters.save"}) == ()
    assert character_references(WRITE, None) == ()
