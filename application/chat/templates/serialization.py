"""Stored template format composition, parsing, metadata, and directory helpers."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from application.chat.dialog_formats import (
    DEFAULT_DIALOG_FORMAT_ID,
    normalize_output_format,
)
from application.runtime.state import BridgeState

from .presets import _normalize_applied_presets

MARK_SCENARIO = "<<<EASYAI_USER_SCENARIO>>>"
MARK_SYSTEM = "<<<EASYAI_SYSTEM_TEMPLATE>>>"
MARK_METADATA = "<<<EASYAI_TEMPLATE_METADATA>>>"
TEMP_SPLIT_META = "_temp_split.json"


def _template_dir(state: BridgeState) -> Path:
    path = Path(state.template_dir_path)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _template_id(path: Path) -> str:
    return path.name


def _normalize_media_selection_mode(value: object) -> str:
    return (
        "semantic"
        if str(value or "").strip().lower() == "semantic"
        else "indexed"
    )


def _safe_session_int(value: Any, default: int = 0) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


def _session_string_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if str(item).strip()]


def _scenario_from_template_like(template: dict[str, Any]) -> str:
    raw_scenario = template.get("scenario")
    if raw_scenario is not None:
        return str(raw_scenario)
    return str(template.get("content") or "")


def _compose_stored_template(
    scenario: str,
    system: str,
    *,
    media_selection_mode: str = "indexed",
    output_format: str = DEFAULT_DIALOG_FORMAT_ID,
    player_character: str = "",
    read_player_speech: bool = False,
    allow_player_dialogue: bool = True,
    base_scenario: str | None = None,
    selected_preset_ids: list[str] | None = None,
    applied_presets: list[dict[str, Any]] | None = None,
) -> str:
    a = (scenario or "").replace("\r\n", "\n").rstrip()
    b = (system or "").replace("\r\n", "\n").rstrip()
    player_name = str(player_character or "").strip()
    metadata_fields: dict[str, Any] = {
        "mediaSelectionMode": _normalize_media_selection_mode(media_selection_mode),
    }
    normalized_output_format = normalize_output_format(output_format)
    if normalized_output_format != DEFAULT_DIALOG_FORMAT_ID:
        metadata_fields["outputFormat"] = normalized_output_format
    if player_name:
        metadata_fields.update(
            {
                "playerCharacter": player_name,
                "readPlayerSpeech": bool(read_player_speech),
                "allowPlayerDialogue": bool(allow_player_dialogue),
            }
        )
    preset_ids = _session_string_list(selected_preset_ids)
    normalized_applied = _normalize_applied_presets(applied_presets)
    normalized_base = (
        str(base_scenario).replace("\r\n", "\n").rstrip()
        if base_scenario is not None
        else None
    )
    if preset_ids or (normalized_base is not None and normalized_base != a):
        metadata_fields["baseScenario"] = (
            normalized_base if normalized_base is not None else a
        )
        metadata_fields["selectedPresetIds"] = preset_ids
        if normalized_applied:
            metadata_fields["appliedPresets"] = normalized_applied
    metadata = json.dumps(
        metadata_fields,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return f"{MARK_METADATA}\n{metadata}\n{MARK_SCENARIO}\n{a}\n{MARK_SYSTEM}\n{b}\n"


def _parse_stored_template_metadata(raw: str) -> dict[str, Any]:
    text = (raw or "").replace("\r\n", "\n")
    if MARK_METADATA not in text:
        return {
            "mediaSelectionMode": "indexed",
            "playerCharacter": "",
            "readPlayerSpeech": False,
            "allowPlayerDialogue": True,
        }
    try:
        start = text.index(MARK_METADATA) + len(MARK_METADATA)
        end = text.index(MARK_SCENARIO, start)
        parsed = json.loads(text[start:end].strip())
    except (ValueError, json.JSONDecodeError):
        parsed = {}
    metadata = parsed if isinstance(parsed, dict) else {}
    player_character = str(metadata.get("playerCharacter") or "").strip()
    result: dict[str, Any] = {
        "mediaSelectionMode": _normalize_media_selection_mode(
            metadata.get("mediaSelectionMode")
        ),
        "playerCharacter": player_character,
        "allowPlayerDialogue": bool(metadata.get("allowPlayerDialogue", True)),
        "readPlayerSpeech": bool(
            metadata.get("readPlayerSpeech", False) and player_character
        ),
    }
    if "baseScenario" in metadata:
        result["baseScenario"] = str(metadata.get("baseScenario") or "").replace(
            "\r\n", "\n"
        )
    preset_ids = _session_string_list(metadata.get("selectedPresetIds"))
    if preset_ids or "selectedPresetIds" in metadata:
        result["selectedPresetIds"] = preset_ids
    applied_presets = _normalize_applied_presets(metadata.get("appliedPresets"))
    if applied_presets:
        result["appliedPresets"] = applied_presets
    if "outputFormat" in metadata:
        result["outputFormat"] = normalize_output_format(metadata.get("outputFormat"))
    return result


def _parse_stored_template(raw: str) -> tuple[str, str]:
    text = (raw or "").replace("\r\n", "\n")
    if MARK_SCENARIO in text and MARK_SYSTEM in text:
        try:
            i = text.index(MARK_SCENARIO) + len(MARK_SCENARIO)
            j = text.index(MARK_SYSTEM, i)
            return text[i:j].strip("\n"), text[j + len(MARK_SYSTEM) :].strip("\n")
        except ValueError:
            pass
    text = text.strip()
    return (text, "") if text else ("", "")


def _read_split_meta(template_dir: Path) -> tuple[str, str] | None:
    meta_path = template_dir / TEMP_SPLIT_META
    if not meta_path.is_file():
        return None
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    has_scenario = isinstance(data.get("scenario"), str)
    has_system = isinstance(data.get("system"), str)
    if not (has_scenario or has_system):
        return None
    scenario = data["scenario"] if has_scenario else ""
    system = data["system"] if has_system else ""
    return scenario, system
