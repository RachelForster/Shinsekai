"""Character profile CRUD, voice binding, deletion, and lightweight scalar mutations."""

from __future__ import annotations

import logging
from pathlib import Path
import sqlite3
from collections.abc import Callable
from typing import Any

from application.runtime.state import _jsonify
from config.character_ops import (
    CharacterProfileError,
    delete_character_and_assets,
    save_character_patch,
)
from core.storage.prefix_relocation_journal import FilePrefixRelocationJournal
from i18n import tr

logger = logging.getLogger(__name__)


def _propagate_character_rename(state: Any, old_name: str, saved_name: str) -> None:
    from application.chat.conversation_library import update_conversation_character
    from application.chat.templates import _rename_template_session_character

    # When unified AppStores is active, character_knowledge_bindings references immutable
    # character.id with ON DELETE CASCADE, so renames require zero binding cascade SQL.
    if getattr(state, "stores", None) is None:
        from application.knowledge.manage_knowledge import rename_character_bindings

        try:
            rename_character_bindings(old_name, saved_name)
        except sqlite3.Error:
            logger.exception(
                "Character rename succeeded but knowledge bindings could not be migrated: %s -> %s",
                old_name,
                saved_name,
            )
    if getattr(state, "template_dir_path", None):
        try:
            _rename_template_session_character(state, old_name, saved_name)
        except OSError:
            pass
    update_conversation_character(state, old_name, saved_name)


def save_character_profile(
    use_case: Any,
    payload: dict[str, Any],
    *,
    validate_payload: Callable[..., None],
) -> dict[str, Any]:
    """Save or update a character profile through ``CharacterPersistenceTarget``."""
    from config.models import (
        SELF_PERSONA_SPRITE_PREFIX,
        is_self_persona,
        is_self_persona_id,
        is_self_persona_name,
    )

    body = payload.get("character", payload)
    if not isinstance(body, dict):
        raise ValueError("character payload must be an object")
    explicit_original_name = str(payload.get("originalName") or "").strip()
    target_id = str(payload.get("id") or body.get("id") or "").strip()
    target_name = str(body.get("name") or "").strip()

    target = use_case._persistence_target()
    existing = (
        (target.get_by_id(target_id) if target_id else None)
        or (target.ensure_self_persona() if is_self_persona_id(target_id) else None)
        or (target.get_by_name(explicit_original_name) if explicit_original_name else None)
    )

    is_self = (
        (existing is not None and is_self_persona(existing))
        or is_self_persona_id(target_id)
        or bool(body.get("is_builtin"))
        or (
            existing is None
            and not explicit_original_name
            and is_self_persona_name(target_name)
        )
    )
    if (
        existing is not None
        and not is_self_persona(existing)
        and is_self_persona_name(target_name)
    ):
        raise ValueError(tr("crud.char.rename_to_self_validation"))
    if is_self and not str(body.get("sprite_prefix") or "").strip():
        body = {**body, "sprite_prefix": SELF_PERSONA_SPRITE_PREFIX}
    if is_self and "display_name" in body:
        from core.chat_history.text import sanitize_user_display_name

        raw_name = str(body["display_name"] or "").strip()
        display_name = sanitize_user_display_name(raw_name)
        if raw_name and not display_name:
            raise ValueError(tr("crud.char.self_display_name_invalid"))
        body = {**body, "display_name": display_name}

    validation_body = (
        {
            "sprite_prefix": getattr(existing, "sprite_prefix", ""),
            "gpt_model_path": getattr(existing, "gpt_model_path", ""),
            "sovits_model_path": getattr(existing, "sovits_model_path", ""),
            "refer_audio_path": getattr(existing, "refer_audio_path", ""),
            **body,
        }
        if existing is not None
        else body
    )
    validate_payload(
        validation_body, allow_remote_voice_paths=use_case._uses_remote_gpt_sovits()
    )

    patch_body = dict(body)
    if existing is None:
        if not str(patch_body.get("color") or "").strip():
            patch_body["color"] = "#d07d7d"
        if not str(patch_body.get("sprite_prefix") or "").strip():
            patch_body["sprite_prefix"] = "temp"
    elif "color" in patch_body and not str(patch_body.get("color") or "").strip():
        patch_body["color"] = "#d07d7d"

    stores = getattr(use_case._state, "stores", None)
    layout = getattr(stores, "layout", None) if stores is not None else None
    state_dir = (
        Path(layout.state_dir)
        if layout is not None
        else (use_case._resource_paths.project_root / "data" / "state")
    )

    try:
        saved_obj, renamed_from, _created = save_character_patch(
            target,
            patch_body,
            original_name=explicit_original_name or None,
            target_id=target_id or None,
            upload_dir=use_case._media_dir("sprite"),
            voice_dir=use_case._media_dir("speech"),
            model_dir=use_case._media_dir("models"),
            project_root=use_case._resource_paths.project_root,
            relocation_journal=FilePrefixRelocationJournal(state_dir),
        )
    except CharacterProfileError as exc:
        raise RuntimeError(str(exc)) from exc
    saved_name = saved_obj.name.strip()

    use_case._refresh_characters_catalog()
    effective_rename_from = renamed_from or (
        explicit_original_name
        if explicit_original_name and explicit_original_name != saved_name
        else None
    )
    if effective_rename_from and effective_rename_from != saved_name:
        _propagate_character_rename(use_case._state, effective_rename_from, saved_name)

    latest_saved = target.get_by_name(saved_name) or saved_obj
    return _jsonify(latest_saved)


def bind_character_voice(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Atomically reload and update only voice-binding fields under ``_mutation_lock``."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    use_case._refresh_characters_catalog()
    latest = use_case._character(name)
    merged = dict(_jsonify(latest))
    merged.update(
        {
            "gpt_model_path": str(payload.get("gpt_model_path") or "").strip(),
            "sovits_model_path": str(payload.get("sovits_model_path") or "").strip(),
            "refer_audio_path": str(payload.get("refer_audio_path") or "").strip(),
            "prompt_text": str(payload.get("prompt_text") or "").strip(),
            "prompt_lang": str(payload.get("prompt_lang") or "").strip(),
        }
    )
    req: dict[str, Any] = {"originalName": name, "character": merged}
    if getattr(latest, "id", None):
        req["id"] = latest.id
    return use_case._save(req)


def delete_character_profile(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    from application.chat.conversation_library import update_conversation_character
    from application.characters.deletion_guard import ensure_unlocked
    from config.models import SELF_PERSONA_ID, is_self_persona, is_self_persona_id, is_self_persona_name

    name = str(payload.get("name") or "").strip()
    confirmed_id = str(payload.get("id") or "").strip()
    target = use_case._persistence_target()
    existing = target.get_by_name(name)
    persona = is_self_persona_name(name) or is_self_persona_id(name) or (
        existing is not None and is_self_persona(existing)
    )
    # Legacy name-only callers cannot accidentally remove a renamed or virtual persona.
    if persona and confirmed_id != SELF_PERSONA_ID:
        raise ValueError(tr("crud.char.self_delete_validation"))
    if confirmed_id and (existing is None or existing.id != confirmed_id or existing.name != name):
        raise ValueError(tr("crud.char.not_found", name=name))
    if existing is not None:
        ensure_unlocked(use_case, existing.id)
        if persona and target.get_by_id(SELF_PERSONA_ID) is None:
            target.ensure_self_persona()
    if not persona and existing is not None and getattr(existing, "undeletable", False):
        raise ValueError(tr("crud.char.builtin_delete_validation", name=existing.name))
    existed = existing is not None
    message, names = delete_character_and_assets(
        target,
        name,
        upload_dir=use_case._media_dir("sprite"),
        voice_dir=use_case._media_dir("speech"),
        model_dir=use_case._media_dir("models"),
        confirmed_id=confirmed_id,
    )
    use_case._refresh_characters_catalog()
    if existed and target.get_by_name(name) is None:
        if getattr(use_case._state, "stores", None) is None:
            from application.knowledge.manage_knowledge import clear_character_bindings

            try:
                clear_character_bindings(name)
            except sqlite3.Error:
                logger.exception(
                    "Character deletion succeeded but knowledge bindings could not be cleared: %s",
                    name,
                )
        update_conversation_character(use_case._state, name)
    return {"message": message, "names": names}


def save_character_emotion_tags(
    use_case: Any, payload: dict[str, Any]
) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    emotion_tags = str(payload.get("emotionTags") or "")
    if not emotion_tags:
        raise ValueError("emotion tags are required")
    return use_case._update_character_fields(name, emotion_tags=emotion_tags)


def save_character_sprite_scale(
    use_case: Any, payload: dict[str, Any]
) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    scale = float(payload.get("scale") or 0)
    return use_case._update_character_fields(name, sprite_scale=scale)
