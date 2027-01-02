"""Resolve immutable SessionLaunchContext snapshots for plugin SessionBehaviors."""

from __future__ import annotations

from collections.abc import Mapping
import json
from pathlib import Path
from typing import Any

from sdk.session_setup import SessionLaunchContext


def _parse_json_mapping(raw: object) -> dict[str, Any]:
    if isinstance(raw, Mapping):
        return dict(raw)
    text = str(raw or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}
    return dict(parsed) if isinstance(parsed, dict) else {}


def _parse_names(raw: object) -> tuple[str, ...]:
    if raw is None:
        return ()
    if isinstance(raw, (list, tuple)):
        return tuple(str(item).strip() for item in raw if str(item).strip())
    text = str(raw or "").strip()
    if not text:
        return ()
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return tuple(part.strip() for part in text.split(",") if part.strip())
    if isinstance(parsed, list):
        return tuple(str(item).strip() for item in parsed if str(item).strip())
    return ()


def _read_split_meta(meta_path_raw: object) -> dict[str, Any]:
    raw_path = str(meta_path_raw or "").strip()
    if not raw_path:
        return {}
    path = Path(raw_path)
    if not path.is_file():
        return {}
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, json.JSONDecodeError):
        return {}
    return dict(parsed) if isinstance(parsed, dict) else {}


def _fallback_prompt_from_messages(messages: object, role: str) -> str:
    if not isinstance(messages, (list, tuple)):
        return ""
    for msg in messages:
        msg_role = (
            msg.get("role")
            if isinstance(msg, Mapping)
            else getattr(msg, "role", None)
        )
        if str(msg_role or "").strip().lower() != role:
            continue
        content = (
            msg.get("content")
            if isinstance(msg, Mapping)
            else getattr(msg, "content", None)
        )
        if isinstance(content, str) and content.strip():
            return content
    return ""


def build_session_launch_context(
    *,
    args: Any,
    config: Any,
    startup: Any,
) -> SessionLaunchContext:
    """Build a read-only SessionLaunchContext from launch args, meta file, and startup."""
    meta = _parse_json_mapping(getattr(args, "behavior_launch_context", ""))
    file_meta = _read_split_meta(meta.get("metaPath"))

    merged: dict[str, Any] = {**file_meta, **meta}
    startup_messages = getattr(startup, "messages", None)
    system_prompt = str(
        merged.get("systemPrompt")
        if merged.get("systemPrompt") is not None
        else (
            merged.get("system")
            if merged.get("system") is not None
            else _fallback_prompt_from_messages(startup_messages, "system")
        )
    )
    user_scenario = str(
        merged.get("userScenario")
        if merged.get("userScenario") is not None
        else (
            merged.get("scenario")
            if merged.get("scenario") is not None
            else _fallback_prompt_from_messages(startup_messages, "user")
        )
    )
    base_scenario = str(
        merged.get("baseScenario")
        if merged.get("baseScenario") is not None
        else user_scenario
    )

    startup_chars = tuple(
        str(name).strip()
        for name in (getattr(startup, "character_names", ()) or ())
        if str(name).strip()
    )
    character_names = startup_chars or _parse_names(getattr(args, "characters", ""))
    primary_names = _parse_names(getattr(args, "primary_characters", ""))
    player_character = str(getattr(args, "player_character", "") or "").strip()

    raw_voice = str(merged.get("voiceLanguage") or "").strip()
    if not raw_voice and config is not None:
        sys_cfg = getattr(getattr(config, "config", None), "system_config", None)
        raw_voice = str(getattr(sys_cfg, "voice_language", "") or "").strip()

    use_cg = (
        bool(merged["useCg"])
        if "useCg" in merged
        else bool(str(getattr(args, "t2i", "") or "").strip())
    )

    return SessionLaunchContext(
        template_id=str(merged.get("templateId") or "").strip(),
        template_name=str(merged.get("templateName") or "").strip(),
        system_prompt=system_prompt,
        base_scenario=base_scenario,
        user_scenario=user_scenario,
        selected_preset_ids=_parse_names(merged.get("selectedPresetIds")),
        character_names=character_names,
        primary_character_names=primary_names,
        player_character=player_character,
        background=str(getattr(args, "bg", "") or ""),
        output_format=str(getattr(args, "output_format", "json_v1") or "json_v1").strip()
        or "json_v1",
        media_selection_mode=str(
            getattr(args, "media_selection_mode", "indexed") or "indexed"
        ).strip()
        or "indexed",
        use_cg=use_cg,
        voice_language=raw_voice,
    )


__all__ = ["build_session_launch_context"]
