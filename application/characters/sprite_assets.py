"""Sprite, sprite-group, and per-sprite voice asset mutations."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from config.character_ops import (
    delete_all_character_sprites,
    delete_character_sprite_voice,
    delete_single_character_sprite,
    save_character_sprite_groups,
    save_character_sprite_voice_text,
    save_character_sprite_voice_type,
    upload_character_sprite_voice,
    upload_character_sprites,
)
from i18n import is_operation_error_message


def upload_sprites(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    group = payload.get("group")
    upload_kwargs: dict[str, Any] = {}
    if group is not None and str(group).strip():
        upload_kwargs["group"] = str(group).strip()
    files = use_case._files(payload.get("paths") or [])
    emotion_tags = str(payload.get("emotionTags") or "")
    target = use_case._persistence_target()
    message, _paths, _tags = upload_character_sprites(
        target,
        name,
        files,
        emotion_tags,
        upload_dir=use_case._media_dir("sprite"),
        **upload_kwargs,
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def save_sprite_groups(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    raw_assignments = payload.get("assignments")
    assignments: dict[int, str | None] | None = None
    if isinstance(raw_assignments, dict):
        assignments = {
            int(k): (None if v is None else str(v))
            for k, v in raw_assignments.items()
        }
    raw_groups = payload.get("spriteGroups")
    sprite_groups = [str(g) for g in raw_groups] if isinstance(raw_groups, list) else None
    opt = lambda key, cast=str: (
        cast(payload[key]) if key in payload and payload[key] is not None else None
    )
    group_kwargs = {
        "sprite_groups": sprite_groups,
        "default_sprite_group": opt("defaultSpriteGroup"),
        "fallback_to_default_group": opt("fallbackToDefaultGroup", bool),
        "assignments": assignments,
        "rename_from": opt("renameFrom"),
        "rename_to": opt("renameTo"),
        "delete_group": opt("deleteGroup"),
        "avatar_type": opt("avatarType"),
    }
    save_character_sprite_groups(use_case._persistence_target(), name, **group_kwargs)
    return use_case._after_reload(name)


def auto_group_sprites(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    from application.characters.sprite.auto_group_sprites import (
        analyze_character_sprite_groups,
    )

    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    character = use_case._character(name)
    avatar_type = (
        str(payload["avatarType"]).strip()
        if payload.get("avatarType") is not None
        else None
    )
    overwrite_existing = bool(payload.get("overwriteExisting", False))
    apply_now = bool(payload.get("apply", False))
    analysis = analyze_character_sprite_groups(
        character,
        avatar_type=avatar_type,
        overwrite_existing=overwrite_existing,
    )
    updated_char = None
    if apply_now and analysis.get("assignments"):
        assignments = {
            int(k): str(v) for k, v in dict(analysis["assignments"]).items()
        }
        save_character_sprite_groups(
            use_case._persistence_target(),
            name,
            sprite_groups=list(analysis.get("spriteGroups") or []),
            assignments=assignments,
            avatar_type=avatar_type,
        )
        updated_char = use_case._after_reload(name)
    return {**analysis, "applied": apply_now, "character": updated_char}


def delete_sprite(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    index = int(payload.get("spriteIndex") or 0)
    message, _paths, _tags = delete_single_character_sprite(
        use_case._persistence_target(), name, index
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def delete_all_sprites(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    message, _paths, _tags = delete_all_character_sprites(
        use_case._persistence_target(),
        name,
        upload_dir=use_case._media_dir("sprite"),
        voice_dir=use_case._media_dir("speech"),
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def upload_sprite_voice(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    sprite_index = int(payload.get("spriteIndex") or 0)
    voice_text = str(payload.get("voiceText") or "").strip()
    character = use_case._character(name)
    voice_type = use_case._normalize_voice_type(payload.get("voiceType"), allow_empty=True)
    if not voice_type:
        has_model = bool(
            str(getattr(character, "gpt_model_path", "") or "").strip()
            and str(getattr(character, "sovits_model_path", "") or "").strip()
        )
        voice_type = "reference" if has_model else "fallback"
    raw_voice_path = str(payload.get("voicePath") or "").strip()
    if not raw_voice_path:
        raise ValueError("voice path is required")
    voice_path = use_case._file(raw_voice_path, field="voice path")
    if voice_type == "reference":
        use_case._validate_reference_audio(str(voice_path))
    message, _path = upload_character_sprite_voice(
        use_case._persistence_target(),
        name,
        sprite_index,
        str(voice_path),
        voice_text,
        voice_type,
        voice_dir=use_case._media_dir("speech"),
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def save_sprite_voice_text(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    sprite_index = int(payload.get("spriteIndex") or 0)
    voice_text = str(payload.get("voiceText") or "").strip()
    character = use_case._character(name)
    sprites = getattr(character, "sprites", []) or []
    if 0 <= sprite_index < len(sprites):
        sprite = sprites[sprite_index]
        voice_type = (
            sprite.get("voice_type")
            if isinstance(sprite, dict)
            else getattr(sprite, "voice_type", None)
        )
        if voice_type == "reference":
            voice_path = use_case._sprite_voice_path(sprite)
            if voice_path and Path(voice_path).is_file():
                use_case._validate_sprite_voice_duration(voice_path, voice_text)
    message = save_character_sprite_voice_text(
        use_case._persistence_target(), name, sprite_index, voice_text
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def save_sprite_voice_type(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    sprite_index = int(payload.get("spriteIndex") or 0)
    voice_type = use_case._normalize_voice_type(payload.get("voiceType"))
    character = use_case._character(name)
    sprites = getattr(character, "sprites", []) or []
    if voice_type == "reference" and 0 <= sprite_index < len(sprites):
        voice_path = use_case._sprite_voice_path(sprites[sprite_index])
        if voice_path:
            if not Path(voice_path).is_file():
                raise ValueError("reference audio file does not exist")
            use_case._validate_reference_audio(voice_path)
    message = save_character_sprite_voice_type(
        use_case._persistence_target(), name, sprite_index, voice_type
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)


def delete_sprite_voice(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    sprite_index = int(payload.get("spriteIndex") or 0)
    message = delete_character_sprite_voice(
        use_case._persistence_target(), name, sprite_index
    )
    if is_operation_error_message(message):
        raise RuntimeError(message)
    return use_case._after_reload(name)
