"""Put the built-in persona back to its preset."""

from __future__ import annotations

from typing import Any

from application.characters.profile_mutations import _propagate_character_rename
from application.runtime.state import _jsonify
from config.character_ops import reset_self_persona as reset_persona_record


def reset_self_persona(use_case: Any, _payload: dict[str, Any]) -> dict[str, Any]:
    """Reset text, pictures and voices; public memories keep hanging on the same identity."""
    from application.characters.deletion_guard import ensure_unlocked
    from config.models import SELF_PERSONA_ID

    ensure_unlocked(use_case, SELF_PERSONA_ID)
    target = use_case._persistence_target()
    preset, renamed_from, files_remain = reset_persona_record(
        target,
        upload_dir=use_case._media_dir("sprite"),
        voice_dir=use_case._media_dir("speech"),
        model_dir=use_case._media_dir("models"),
    )
    use_case._refresh_characters_catalog()
    if renamed_from:
        _propagate_character_rename(use_case._state, renamed_from, preset.name)
    saved = target.get_by_name(preset.name) or preset
    return {"character": _jsonify(saved), "filesRemain": files_remain}
