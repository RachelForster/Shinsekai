"""Template catalog listing, saving, generation, and character selection resolution."""

from __future__ import annotations

from typing import Any

from ai.llm.template_generator import (
    NoValidCharactersError,
    resolve_chat_template_characters,
)
from application.chat.dialog_formats import normalize_output_format
from application.runtime.state import BridgeState
from config.config_manager import character_name_key
from sdk.host.path_utils import safe_child_path, safe_filename

from .runtime import _compose_for_llm
from .serialization import (
    _compose_stored_template,
    _normalize_media_selection_mode,
    _parse_stored_template,
    _parse_stored_template_metadata,
    _scenario_from_template_like,
    _template_dir,
    _template_id,
)


def _list_templates(state: BridgeState) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for path in sorted(
        _template_dir(state).glob("*.txt"), key=lambda item: item.name.lower()
    ):
        try:
            raw = path.read_text(encoding="utf-8")
        except OSError:
            continue
        scenario, system = _parse_stored_template(raw)
        metadata = _parse_stored_template_metadata(raw)
        row: dict[str, Any] = {
            "content": _compose_for_llm(scenario, system),
            "id": _template_id(path),
            "name": path.stem,
            "path": path.as_posix(),
            "scenario": scenario,
            "system": system,
            "mediaSelectionMode": metadata["mediaSelectionMode"],
            "playerCharacter": metadata["playerCharacter"],
            "readPlayerSpeech": metadata["readPlayerSpeech"],
            "allowPlayerDialogue": metadata["allowPlayerDialogue"],
            "updatedAt": str(int(path.stat().st_mtime)),
        }
        if "baseScenario" in metadata:
            row["baseScenario"] = metadata["baseScenario"]
        if "selectedPresetIds" in metadata:
            row["selectedPresetIds"] = metadata["selectedPresetIds"]
        if "appliedPresets" in metadata:
            row["appliedPresets"] = metadata["appliedPresets"]
        if "outputFormat" in metadata:
            row["outputFormat"] = metadata["outputFormat"]
        rows.append(row)
    return rows


def _save_template_summary(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    template = payload.get("template", payload)
    if not isinstance(template, dict):
        raise ValueError("template payload must be an object")
    name = str(template.get("name") or template.get("id") or "").strip()
    if not name:
        raise ValueError("template name is required")
    scenario = _scenario_from_template_like(template)
    system = str(template.get("system") or "")
    media_selection_mode = _normalize_media_selection_mode(
        template.get("mediaSelectionMode")
    )
    output_format = normalize_output_format(template.get("outputFormat"))
    file_name = safe_filename(name, default_suffix=".txt")
    base_scenario = (
        str(template.get("baseScenario") or "")
        if "baseScenario" in template
        else None
    )
    selected_preset_ids = (
        template.get("selectedPresetIds")
        if isinstance(template.get("selectedPresetIds"), list)
        else None
    )
    applied_presets = (
        template.get("appliedPresets")
        if isinstance(template.get("appliedPresets"), list)
        else None
    )
    safe_child_path(_template_dir(state), file_name).write_text(
        _compose_stored_template(
            scenario,
            system,
            media_selection_mode=media_selection_mode,
            output_format=output_format,
            player_character=str(template.get("playerCharacter") or ""),
            read_player_speech=bool(template.get("readPlayerSpeech", False)),
            allow_player_dialogue=bool(template.get("allowPlayerDialogue", True)),
            base_scenario=base_scenario,
            selected_preset_ids=selected_preset_ids,
            applied_presets=applied_presets,
        ),
        encoding="utf-8",
    )
    for row in _list_templates(state):
        if row["id"] == file_name:
            return row
    raise RuntimeError("template was saved but not found")


def _resolve_template_character_names(state: BridgeState, selected: Any) -> list[str]:
    """Return the canonical valid character names used by every template-flow boundary."""
    if not isinstance(selected, list):
        raise ValueError("characters must be a list")
    resolved = resolve_chat_template_characters(selected, state.config_manager)
    resolved_names = [name for name, _character in resolved]
    if selected and not resolved_names:
        raise NoValidCharactersError()
    return resolved_names


def _generate_template_summary(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    selected = payload.get("characters") or []
    resolved_names = _resolve_template_character_names(state, selected)
    if not resolved_names:
        raise NoValidCharactersError()
    from ai.llm.template_generator import normalize_selected_backgrounds

    background_names = normalize_selected_backgrounds(
        payload.get("backgroundNames"),
        payload.get("backgroundName"),
    )
    background: Any = background_names if background_names else ""
    voice_language = str(payload.get("voiceLanguage") or "").strip()
    if voice_language:
        sc = state.config_manager.config.system_config.model_copy(deep=True)
        sc.voice_language = voice_language
        state.config_manager.config.system_config = sc
        state.config_manager.save_system_config()
    max_speech_chars = max(0, int(payload.get("maxSpeechChars") or 0))
    max_dialog_items = max(0, int(payload.get("maxDialogItems") or 0))
    prompt_mode = str(payload.get("characterPromptMode") or "").strip().lower()
    from application.chat.player_control import resolve_player

    player_character = resolve_player(
        state.config_manager, resolved_names, payload.get("playerCharacter")
    )
    primary_characters = (
        _resolve_template_character_names(state, payload.get("primaryCharacters") or [])
        if prompt_mode == "compact"
        else None
    )
    media_selection_mode = _normalize_media_selection_mode(
        payload.get("mediaSelectionMode")
    )
    output_format = normalize_output_format(payload.get("outputFormat"))
    if primary_characters is not None:
        if player_character and player_character not in primary_characters:
            primary_characters.append(player_character)
        selected_keys = {character_name_key(name) for name in resolved_names}
        primary_characters = [
            name
            for name in primary_characters
            if character_name_key(name) in selected_keys
        ]
    read_player_speech = bool(player_character and payload.get("readPlayerSpeech", False))
    content, result = state.template_generator.generate_chat_template(
        resolved_names,
        background,
        bool(payload.get("useEffect", True)),
        bool(payload.get("useCg", False)),
        bool(payload.get("useTranslation", True)),
        bool(payload.get("useCot", False)),
        bool(payload.get("useChoice", True)),
        bool(payload.get("useNarration", True)),
        bool(payload.get("useStat", True)),
        max_speech_chars=max_speech_chars,
        max_dialog_items=max_dialog_items,
        primary_characters=primary_characters,
        media_selection_mode=media_selection_mode,
        player_character=player_character,
        read_player_speech=read_player_speech,
        allow_player_dialogue=bool(payload.get("allowPlayerDialogue", True)),
        output_format=output_format,
    )
    output_name = str(result or "").strip()
    name = str(output_name or payload.get("name") or "generated").strip()
    scenario = str(payload.get("scenario") or "")
    row = {
        "content": _compose_for_llm(scenario, content),
        "id": "",
        "name": name,
        "path": "",
        "scenario": scenario,
        "system": content,
        "mediaSelectionMode": media_selection_mode,
        "outputFormat": output_format,
        "playerCharacter": player_character,
        "readPlayerSpeech": read_player_speech,
        "allowPlayerDialogue": bool(payload.get("allowPlayerDialogue", True)),
        "updatedAt": "",
        "resolvedCharacters": resolved_names,
    }
    row["generationMessage"] = result
    return row


def _resolve_launch_primary_characters(
    state: BridgeState,
    source: dict[str, Any],
    characters: list[str],
    player_character: str,
) -> list[str] | None:
    """Resolve canonical compact-mode primary characters for a launched chat session."""
    mode_source = source
    if "characterPromptMode" not in mode_source:
        editor_session = source.get("editorSession")
        if isinstance(editor_session, dict) and "characterPromptMode" in editor_session:
            mode_source = editor_session
    prompt_mode = str(mode_source.get("characterPromptMode") or "").strip().lower()
    if prompt_mode != "compact":
        return None
    raw_primary = mode_source.get("primaryCharacters")
    primary_candidates = raw_primary if isinstance(raw_primary, list) else []
    resolved_primary = [
        name
        for name, _character in resolve_chat_template_characters(
            primary_candidates, state.config_manager
        )
    ]
    if (
        not source.get("storyPath")
        and player_character
        and player_character not in resolved_primary
    ):
        resolved_primary.append(player_character)
    selected_keys = {character_name_key(name) for name in characters}
    return [
        name
        for name in resolved_primary
        if character_name_key(name) in selected_keys
    ]
