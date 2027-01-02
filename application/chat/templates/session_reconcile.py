"""Character reconciliation, rename cascading, and regeneration for template sessions."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ai.llm.template_generator import (
    NoValidCharactersError,
    resolve_chat_template_characters,
)
from application.chat.dialog_formats import normalize_output_format
from application.chat.director_prompt_mode import system_prompt_mode_stale
from application.chat.presentation.initial_sprite import (
    initial_sprite_path_for_characters,
)
from application.runtime.state import BridgeState
from config.config_manager import character_name_key
from config.models import is_self_persona, is_self_persona_name

from .serialization import _safe_session_int, _session_string_list


PersistRepair = Callable[[BridgeState, dict[str, Any]], None]


def _persist_template_session_repair(
    state: BridgeState, raw: dict[str, Any]
) -> None:
    from application.chat.history.session_store import save_template_session

    save_template_session(state.template_dir_path, raw)


def _persist_template_setup_draft_repair(
    state: BridgeState, raw: dict[str, Any]
) -> None:
    from application.chat.history.session_store import save_template_setup_draft

    save_template_setup_draft(state.template_dir_path, raw)


def _regenerate_template_session_system(
    state: BridgeState,
    raw: dict[str, Any],
) -> str | None:
    """Regenerate non-manually-edited template session system prompt text."""
    if bool(raw.get("system_manually_edited")):
        return None
    template_generator = getattr(state, "template_generator", None)
    config_manager = getattr(state, "config_manager", None)
    if template_generator is None or config_manager is None:
        return None
    selected = _session_string_list(raw.get("selected_characters"))
    if not selected:
        return None
    resolved_names = [
        name
        for name, _character in resolve_chat_template_characters(
            selected, config_manager
        )
    ]
    if not resolved_names:
        return None
    from application.chat.player_control import resolve_player

    try:
        player_character = resolve_player(
            config_manager,
            resolved_names,
            raw.get("player_character"),
        )
    except ValueError:
        player_character = ""
    prompt_mode = str(raw.get("character_prompt_mode") or "").strip().lower()
    primary_characters: list[str] | None = None
    if prompt_mode == "compact":
        resolved_primary = [
            name
            for name, _character in resolve_chat_template_characters(
                _session_string_list(raw.get("primary_characters")),
                config_manager,
            )
        ]
        if player_character and player_character not in resolved_primary:
            resolved_primary.append(player_character)
        selected_keys = {character_name_key(name) for name in resolved_names}
        primary_characters = [
            name
            for name in resolved_primary
            if character_name_key(name) in selected_keys
        ]
    media_selection_mode = (
        "semantic"
        if str(raw.get("media_selection_mode") or "").strip().lower() == "semantic"
        else "indexed"
    )
    try:
        content, _result = template_generator.generate_chat_template(
            resolved_names,
            str(raw.get("background") or ""),
            bool(raw.get("use_effect_yes", True)),
            bool(raw.get("use_cg_yes", False)),
            bool(raw.get("use_tr_yes", True)),
            bool(raw.get("use_cot_yes", False)),
            bool(raw.get("use_choice_yes", True)),
            bool(raw.get("use_narration_yes", True)),
            bool(raw.get("use_stat_yes", True)),
            max_speech_chars=_safe_session_int(raw.get("max_speech_chars")),
            max_dialog_items=_safe_session_int(raw.get("max_dialog_items")),
            primary_characters=primary_characters,
            media_selection_mode=media_selection_mode,
            player_character=player_character,
            read_player_speech=bool(
                player_character and raw.get("read_player_speech", False)
            ),
            allow_player_dialogue=bool(raw.get("allow_player_dialogue", True)),
            output_format=normalize_output_format(raw.get("output_format")),
        )
    except NoValidCharactersError:
        return None
    return content


def _reconcile_template_session_characters(
    state: BridgeState,
    raw: dict[str, Any] | None,
    persist: PersistRepair | None = None,
) -> dict[str, Any] | None:
    """Remove stale names and canonicalize restored template selections."""
    if not raw:
        return raw
    selected = _session_string_list(raw.get("selected_characters"))
    resolved = resolve_chat_template_characters(selected, state.config_manager)
    resolved_names = [name for name, _character in resolved]
    resolved_by_key = {
        character_name_key(name): name
        for name in resolved_names
        if character_name_key(name)
    }
    primary = _session_string_list(raw.get("primary_characters"))
    resolved_primary: list[str] = []
    seen_primary_keys: set[str] = set()
    for name in primary:
        key = character_name_key(name)
        canonical_name = resolved_by_key.get(key)
        if canonical_name and key not in seen_primary_keys:
            resolved_primary.append(canonical_name)
            seen_primary_keys.add(key)

    prompt_mode = str(raw.get("character_prompt_mode") or "").strip().lower()
    if prompt_mode == "compact" and not resolved_primary:
        prompt_mode = ""
    saved_player = str(raw.get("player_character") or "")
    resolved_player = resolved_by_key.get(character_name_key(saved_player), "")
    if not resolved_player and saved_player:
        candidate_player = state.config_manager.get_character_by_name(saved_player)
        if candidate_player is not None and is_self_persona(candidate_player):
            resolved_player = candidate_player.name
    system_stale = bool(raw.get("system_stale")) or system_prompt_mode_stale(
        state.config_manager,
        str(raw.get("system_template_text") or ""),
        output_format=raw.get("output_format"),
        media_selection_mode=raw.get("media_selection_mode"),
    )
    if (
        resolved_names == selected
        and resolved_primary == primary
        and prompt_mode == str(raw.get("character_prompt_mode") or "")
        and saved_player == resolved_player
        and not system_stale
    ):
        return raw

    repaired = dict(raw)
    repaired["selected_characters"] = resolved_names
    repaired["primary_characters"] = resolved_primary
    repaired["character_prompt_mode"] = prompt_mode
    repaired["player_character"] = resolved_player
    repaired["init_sprite_path"] = initial_sprite_path_for_characters(
        state.config_manager,
        str(raw.get("init_sprite_path") or ""),
        resolved_names,
    )
    if (
        (saved_player != resolved_player or system_stale)
        and not bool(repaired.get("system_manually_edited"))
        and (system_stale or str(repaired.get("system_template_text") or "").strip())
    ):
        regenerated = _regenerate_template_session_system(state, repaired)
        if regenerated:
            repaired["system_template_text"] = regenerated
    repaired.pop("system_stale", None)
    try:
        (persist or _persist_template_session_repair)(state, repaired)
    except OSError:
        pass
    return repaired


def _rename_template_session_character(
    state: BridgeState,
    original_name: str,
    saved_name: str,
) -> None:
    """Carry a character rename into both persisted template selections."""
    if not character_name_key(original_name) or character_name_key(
        original_name
    ) == character_name_key(saved_name):
        return
    from application.chat.history.session_store import (
        load_template_session,
        load_template_setup_draft,
    )

    for raw, persist in (
        (load_template_session(state.template_dir_path), _persist_template_session_repair),
        (load_template_setup_draft(state.template_dir_path), _persist_template_setup_draft_repair),
    ):
        if raw:
            _rename_character_in_snapshot(state, raw, original_name, saved_name, persist)


def _rename_character_in_snapshot(
    state: BridgeState,
    raw: dict[str, Any],
    original_name: str,
    saved_name: str,
    persist: PersistRepair,
) -> None:
    original_key = character_name_key(original_name)
    selected = _session_string_list(raw.get("selected_characters"))
    renamed = [
        saved_name if character_name_key(name) == original_key else name
        for name in selected
    ]
    raw_player = str(raw.get("player_character") or "")
    renamed_player = (
        saved_name if character_name_key(raw_player) == original_key else raw_player
    )
    primary = _session_string_list(raw.get("primary_characters"))
    renamed_primary = [
        saved_name if character_name_key(name) == original_key else name
        for name in primary
    ]
    saved_char = state.config_manager.get_character_by_name(saved_name)
    is_self_rename = is_self_persona_name(original_name) or (
        saved_char is not None and is_self_persona(saved_char)
    )
    has_non_manual_system = (
        not bool(raw.get("system_manually_edited"))
        and bool(str(raw.get("system_template_text") or "").strip())
    )
    refs_changed = (
        renamed != selected or renamed_player != raw_player or renamed_primary != primary
    )
    if not refs_changed and not (is_self_rename and has_non_manual_system):
        return
    repaired = dict(raw)
    repaired["selected_characters"] = renamed
    repaired["player_character"] = renamed_player
    repaired["primary_characters"] = renamed_primary
    if has_non_manual_system:
        regenerated = _regenerate_template_session_system(state, repaired)
        if regenerated:
            repaired["system_template_text"] = regenerated
    repaired.pop("system_stale", None)
    reconciled = _reconcile_template_session_characters(state, repaired, persist)
    if reconciled is repaired:
        persist(state, repaired)
