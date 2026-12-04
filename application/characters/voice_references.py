"""Character multi-emotion voice reference CRUD use cases."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ai.asr.voice_emotion import AUDIO_EXTENSIONS, probe_audio_duration
from config.character_ops import (
    delete_character_voice_references,
    update_character_voice_references,
    upload_character_voice_references,
)


def upload_voice_references(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Upload one or more audio clips into the character's ``voice_refs`` bank."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    raw_paths = payload.get("paths") or []
    resolved = use_case._resource_paths.input_files(raw_paths, field="voice reference")
    if not resolved:
        raise ValueError("at least one voice file path is required")
    for path in resolved:
        if Path(path).suffix.lower() not in AUDIO_EXTENSIONS:
            raise ValueError(f"Unsupported voice audio format: {Path(path).name}")

    upload_character_voice_references(
        use_case._persistence_target(),
        name,
        resolved,
        voice_dir=use_case._media_dir("speech"),
        duration_probe=probe_audio_duration,
    )
    return use_case._after_reload(name)


def update_voice_references(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Update emotion, trigger tag, transcript text, and language metadata."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    items = payload.get("items")
    if not isinstance(items, list):
        raise ValueError("items must be a list")
    update_character_voice_references(use_case._persistence_target(), name, items)
    return use_case._after_reload(name)


def delete_voice_references(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Delete one or more voice reference entries by id."""
    name = str(payload.get("name") or "").strip()
    if not name:
        raise ValueError("character name is required")
    ids = payload.get("ids")
    if not isinstance(ids, list) or not ids:
        raise ValueError("ids must be a non-empty list")
    delete_character_voice_references(
        use_case._persistence_target(),
        name,
        [str(item_id) for item_id in ids],
        voice_dir=use_case._media_dir("speech"),
    )
    return use_case._after_reload(name)


__all__ = [
    "delete_voice_references",
    "update_voice_references",
    "upload_voice_references",
]
