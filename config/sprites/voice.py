"""Sprite voice-type normalization helpers for legacy character data."""

from __future__ import annotations

from typing import Any, MutableMapping


VALID_SPRITE_VOICE_TYPES = {"fallback", "preset", "reference"}


def _field(sprite: Any, key: str) -> Any:
    return sprite.get(key) if isinstance(sprite, dict) else getattr(sprite, key, None)


def plays_fixed_recording(sprite: Any) -> bool:
    """Whether showing ``sprite`` plays its recorded line instead of a voice made from the reply."""
    return _field(sprite, "voice_type") == "preset" and bool(str(_field(sprite, "voice_path") or "").strip())


def normalize_sprite_voice_types(character_data: MutableMapping[str, Any]) -> MutableMapping[str, Any]:
    """Normalize legacy sprite voice semantics while reading characters."""
    sprites = character_data.get("sprites")
    if not isinstance(sprites, list):
        return character_data
    for sprite in sprites:
        if not isinstance(sprite, dict):
            continue
        voice_type = str(sprite.get("voice_type") or "").strip().lower()
        if voice_type in VALID_SPRITE_VOICE_TYPES:
            sprite["voice_type"] = voice_type
            continue
        voice_path = str(sprite.get("voice_path") or "").strip()
        if not voice_path:
            continue
        voice_text = str(sprite.get("voice_text") or "").strip()
        sprite["voice_type"] = "reference" if voice_text else "fallback"
    return character_data
