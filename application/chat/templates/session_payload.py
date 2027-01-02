"""Template session serialization, launch resume, translation repair, and save/load payloads."""

from __future__ import annotations

from typing import Any

from ai.llm.template_generator import NoValidCharactersError, normalize_selected_backgrounds
from application.chat.dialog_formats import normalize_output_format
from application.chat.presentation.initial_sprite import (
    initial_sprite_path_for_characters,
)
from application.runtime.state import BridgeState
from config.config_manager import character_name_key
from core.chat_history.models import VALID_MEMORY_MODES

from .catalog import _resolve_template_character_names
from .presets import _normalize_applied_presets
from .serialization import (
    _normalize_media_selection_mode,
    _parse_stored_template,
    _read_split_meta,
    _safe_session_int,
    _session_string_list,
    _template_dir,
)
from .session_reconcile import (
    PersistRepair,
    _persist_template_session_repair,
    _reconcile_template_session_characters,
)


def _template_session_to_frontend(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not raw:
        return None
    background_names = normalize_selected_backgrounds(
        _session_string_list(raw.get("background_names")), raw.get("background")
    )
    background = background_names[0] if background_names else str(raw.get("background") or "")
    payload = {
        "background": background,
        "backgroundNames": background_names,
        "effectNames": _session_string_list(raw.get("effect_names")),
        "enableMobileAccess": bool(raw.get("enable_mobile_access", False)),
        "filenameStub": str(raw.get("filename_stub") or ""),
        "historyPath": str(raw.get("history_file") or ""),
        "initSpritePath": str(raw.get("init_sprite_path") or ""),
        "showInitialSprite": raw.get("show_initial_sprite", True) is not False,
        "maxDialogItems": _safe_session_int(raw.get("max_dialog_items")),
        "maxSpeechChars": _safe_session_int(raw.get("max_speech_chars")),
        "roomId": str(raw.get("room_id") or ""),
        "scenario": str(raw.get("scenario_text") or ""),
        "selectedCharacters": _session_string_list(raw.get("selected_characters")),
        "system": str(raw.get("system_template_text") or ""),
        "templateFileDropdown": str(raw.get("template_file_dropdown") or ""),
        "workflowPath": str(raw.get("workflow_path") or ""),
        "useCg": bool(raw.get("use_cg_yes", False)),
        "useChoice": bool(raw.get("use_choice_yes", True)),
        "useCot": bool(raw.get("use_cot_yes", False)),
        "useEffect": bool(raw.get("use_effect_yes", True)),
        "useNarration": bool(raw.get("use_narration_yes", True)),
        "useStat": bool(raw.get("use_stat_yes", True)),
        "useTranslation": bool(raw.get("use_tr_yes", True)),
        "voiceLanguage": str(raw.get("voice_lang") or ""),
        "mediaSelectionMode": _normalize_media_selection_mode(
            raw.get("media_selection_mode")
        ),
    }
    prompt_mode = str(raw.get("character_prompt_mode") or "").strip().lower()
    if prompt_mode in {"compact", "full"}:
        payload["characterPromptMode"] = prompt_mode
        payload["primaryCharacters"] = _session_string_list(
            raw.get("primary_characters")
        )
    payload["playerCharacter"] = str(raw.get("player_character") or "")
    payload["readPlayerSpeech"] = bool(raw.get("read_player_speech", False))
    payload["allowPlayerDialogue"] = bool(raw.get("allow_player_dialogue", True))
    if (memory_mode := str(raw.get("memory_mode") or "")) in VALID_MEMORY_MODES:
        payload["memoryMode"] = memory_mode
    if isinstance(auto_switch := raw.get("auto_outfit_switch"), bool):
        payload["autoOutfitSwitch"] = auto_switch
    if isinstance(initial_outfits := raw.get("initial_outfits"), dict):
        payload["initialOutfits"] = initial_outfits
    if "base_scenario" in raw:
        payload["baseScenario"] = str(raw.get("base_scenario") or "")
    if "selected_preset_ids" in raw:
        payload["selectedPresetIds"] = _session_string_list(
            raw.get("selected_preset_ids")
        )
    if "applied_presets" in raw:
        applied_presets = _normalize_applied_presets(raw.get("applied_presets"))
        if applied_presets:
            payload["appliedPresets"] = applied_presets
    if isinstance(system_manually_edited := raw.get("system_manually_edited"), bool):
        payload["systemManuallyEdited"] = system_manually_edited
    if "output_format" in raw:
        payload["outputFormat"] = normalize_output_format(raw.get("output_format"))
    return payload


def _has_untranslated_template_keys(*values: Any) -> bool:
    return any("template_gen." in str(value or "") for value in values)


def _repair_template_session_if_needed(
    state: BridgeState,
    raw: dict[str, Any] | None,
    persist: PersistRepair = _persist_template_session_repair,
) -> dict[str, Any] | None:
    if not raw or not _has_untranslated_template_keys(
        raw.get("scenario_text"), raw.get("system_template_text")
    ):
        return raw
    selected = raw.get("selected_characters") or []
    if not isinstance(selected, list) or not selected:
        return raw
    try:
        content, _result = state.template_generator.generate_chat_template(
            [str(item) for item in selected if str(item)],
            _session_string_list(raw.get("background_names"))
            or str(raw.get("background") or ""),
            bool(raw.get("use_effect_yes", True)),
            bool(raw.get("use_cg_yes", False)),
            bool(raw.get("use_tr_yes", True)),
            bool(raw.get("use_cot_yes", False)),
            bool(raw.get("use_choice_yes", True)),
            bool(raw.get("use_narration_yes", True)),
            bool(raw.get("use_stat_yes", True)),
            max_speech_chars=_safe_session_int(raw.get("max_speech_chars")),
            max_dialog_items=_safe_session_int(raw.get("max_dialog_items")),
            primary_characters=(
                _session_string_list(raw.get("primary_characters"))
                if str(raw.get("character_prompt_mode") or "").strip().lower()
                == "compact"
                else None
            ),
            media_selection_mode=_normalize_media_selection_mode(
                raw.get("media_selection_mode")
            ),
            output_format=normalize_output_format(raw.get("output_format")),
        )
    except NoValidCharactersError:
        return raw
    repaired = dict(raw)
    if _has_untranslated_template_keys(repaired.get("scenario_text")):
        repaired["scenario_text"] = ""
    repaired["system_template_text"] = content
    try:
        persist(state, repaired)
    except Exception:
        pass
    return repaired


def _repair_template_parts_from_session_if_needed(
    state: BridgeState,
    scenario: str,
    system: str,
) -> tuple[str, str]:
    if not _has_untranslated_template_keys(scenario, system):
        return scenario, system
    from application.chat.history.session_store import load_template_session

    repaired = _repair_template_session_if_needed(
        state, load_template_session(state.template_dir_path)
    )
    if not repaired:
        return scenario, system
    return str(repaired.get("scenario_text") or ""), str(
        repaired.get("system_template_text") or ""
    )


def _resume_template_parts(state: BridgeState) -> tuple[str, str, str] | None:
    template_dir = _template_dir(state)
    temp_path = template_dir / "_temp.txt"
    if temp_path.is_file() and temp_path.stat().st_size > 0:
        split_meta = _read_split_meta(template_dir)
        if split_meta is not None:
            scenario, system = _repair_template_parts_from_session_if_needed(
                state, split_meta[0], split_meta[1]
            )
            return scenario, system, "_temp.txt"
        try:
            scenario, system = _parse_stored_template(
                temp_path.read_text(encoding="utf-8")
            )
        except OSError:
            scenario, system = "", ""
        if scenario.strip() or system.strip():
            return scenario, system, "_temp.txt"

    candidates = [
        item
        for item in template_dir.glob("*.txt")
        if item.is_file() and item.name != "_temp.txt"
    ]
    if not candidates:
        return None
    path = max(candidates, key=lambda item: item.stat().st_mtime)
    try:
        scenario, system = _parse_stored_template(path.read_text(encoding="utf-8"))
    except OSError:
        return None
    if scenario.strip() or system.strip():
        return scenario, system, path.name
    return None


def _load_template_session_payload(state: BridgeState) -> dict[str, Any] | None:
    from application.chat.history.session_store import load_template_session

    raw = load_template_session(state.template_dir_path)
    raw = _reconcile_template_session_characters(state, raw)
    raw = _repair_template_session_if_needed(state, raw)
    return _template_session_to_frontend(raw)


def _save_template_session_payload(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    """Record a launch; an ordinary chat also becomes the setup page's latest options.

    A chat started elsewhere sends ``keepSetupDraft``: what is on the setup page stays.
    """
    from application.chat.history.session_store import save_template_session

    behavior_id = str(payload.get("behaviorId") or "").strip()
    save_template_session(
        state.template_dir_path,
        _template_session_record(state, payload),
        as_setup_draft=not (payload.get("keepSetupDraft") or behavior_id),
    )
    loaded = _load_template_session_payload(state)
    if loaded is None:
        raise RuntimeError("template session was saved but not found")
    return loaded


def _template_session_record(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    selected_characters = _resolve_template_character_names(
        state,
        payload.get("selectedCharacters") or [],
    )
    init_sprite_path = initial_sprite_path_for_characters(
        state.config_manager,
        str(payload.get("initSpritePath") or ""),
        selected_characters,
    )
    prompt_mode = str(payload.get("characterPromptMode") or "").strip().lower()
    if prompt_mode not in {"compact", "full"}:
        prompt_mode = "full" if len(selected_characters) <= 4 else ""
    primary_characters = _resolve_template_character_names(state, payload.get("primaryCharacters") or [])
    selected_keys = {character_name_key(name) for name in selected_characters}
    primary_characters = [name for name in primary_characters if character_name_key(name) in selected_keys]
    background_names = normalize_selected_backgrounds(
        _session_string_list(payload.get("backgroundNames")), payload.get("background")
    )
    background = background_names[0] if background_names else str(payload.get("background") or "").strip()
    data = {
        "player_character": str(payload.get("playerCharacter") or ""),
        "read_player_speech": bool(payload.get("readPlayerSpeech", False)),
        "allow_player_dialogue": bool(payload.get("allowPlayerDialogue", True)),
        "selected_characters": selected_characters,
        "character_prompt_mode": prompt_mode,
        "primary_characters": primary_characters,
        "background": background,
        "background_names": background_names,
        "effect_names": _session_string_list(payload.get("effectNames")),
        "enable_mobile_access": bool(payload.get("enableMobileAccess", False)),
        "voice_lang": str(payload.get("voiceLanguage") or ""),
        "use_effect_yes": bool(payload.get("useEffect", True)),
        "use_tr_yes": bool(payload.get("useTranslation", True)),
        "use_cg_yes": bool(payload.get("useCg", False)),
        "use_cot_yes": bool(payload.get("useCot", False)),
        "use_choice_yes": bool(payload.get("useChoice", True)),
        "use_narration_yes": bool(payload.get("useNarration", True)),
        "use_stat_yes": bool(payload.get("useStat", True)),
        "max_speech_chars": _safe_session_int(payload.get("maxSpeechChars")),
        "max_dialog_items": _safe_session_int(payload.get("maxDialogItems")),
        "scenario_text": str(payload.get("scenario") or ""),
        "system_template_text": str(payload.get("system") or ""),
        "filename_stub": str(payload.get("filenameStub") or ""),
        "template_file_dropdown": str(payload.get("templateFileDropdown") or ""),
        "init_sprite_path": init_sprite_path,
        "show_initial_sprite": payload.get("showInitialSprite", True) is not False,
        "history_file": str(payload.get("historyPath") or ""),
        "room_id": str(payload.get("roomId") or ""),
        "workflow_path": str(payload.get("workflowPath") or ""),
        "media_selection_mode": _normalize_media_selection_mode(
            payload.get("mediaSelectionMode")
        ),
    }
    if (memory_mode := str(payload.get("memoryMode") or "")) in VALID_MEMORY_MODES:
        data["memory_mode"] = memory_mode
    if payload.get("systemStale") is True:
        data["system_stale"] = True
    if isinstance(auto_switch := payload.get("autoOutfitSwitch"), bool):
        data["auto_outfit_switch"] = auto_switch
    if isinstance(initial_outfits := payload.get("initialOutfits"), dict):
        data["initial_outfits"] = initial_outfits
    if "baseScenario" in payload:
        data["base_scenario"] = str(payload.get("baseScenario") or "")
    if "selectedPresetIds" in payload:
        data["selected_preset_ids"] = _session_string_list(payload.get("selectedPresetIds"))
    if "appliedPresets" in payload:
        data["applied_presets"] = _normalize_applied_presets(payload.get("appliedPresets"))
    if isinstance(system_manually_edited := payload.get("systemManuallyEdited"), bool):
        data["system_manually_edited"] = system_manually_edited
    if "outputFormat" in payload:
        data["output_format"] = normalize_output_format(payload.get("outputFormat"))
    return data
