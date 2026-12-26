"""Validation helpers for the runtime dialogue output contract."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, XML_DIALOG_FORMAT_ID
from sdk.messages import LLMDialogMessage
from core.messaging.outfit_cue import PendingOutfit, json_outfit_cue
from core.messaging.dialog_tokens import (
    BGM_ALIASES,
    CG_ALIASES,
    CHOICE_ALIASES,
    COT_ALIASES,
    NARR_ALIASES,
    SCENE_ALIASES,
    STAT_ALIASES,
    normalize_character_name,
)

_REQUIRED_DIALOG_FIELDS = frozenset({"character_name", "speech"})
_NON_MEDIA_SYSTEM_NAMES = (
    CG_ALIASES | CHOICE_ALIASES | COT_ALIASES | NARR_ALIASES | STAT_ALIASES
)
_REQUIRED_MEDIA_SYSTEM_NAMES = BGM_ALIASES | SCENE_ALIASES


def _has_non_empty_media_value(item: dict[str, Any], field: str) -> bool:
    if field not in item:
        return False
    value = item.get(field)
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    return True


def characters_need_no_media(_speaker: str) -> bool:
    """Speaker rule of replies that leave expressions to the stage director.

    A character's line needs no sprite (the director picks it); scene and BGM items still need theirs.
    """
    return False


def parse_and_validate_dialog_output(
    content: Any,
    *,
    media_selection_mode: str = "indexed",
    speaker_requires_media: Callable[[str], bool] | None = None,
    format_id: str | None = None,
) -> tuple[bool, list[dict[str, Any]]]:
    """Validate *content* against the active dialogue output contract and return items."""
    fmt_key = str(format_id or "").strip().lower()
    if fmt_key and fmt_key != "json_v1":
        if not isinstance(content, str):
            return False, []
        from core.messaging.formats.registry import resolve_dialog_format

        fmt = resolve_dialog_format(fmt_key)
        if not _validate_non_json_format(
            fmt,
            content,
            media_selection_mode=media_selection_mode,
            speaker_requires_media=speaker_requires_media,
        ):
            return False, []
        parsed = fmt.parse_complete(content)
        if not parsed:
            return False, []
        return True, [msg.model_dump(by_alias=True) for msg in parsed]
    if not isinstance(content, str) or not content.strip():
        return False, []
    try:
        payload = json.loads(content)
    except (TypeError, ValueError):
        return False, []
    if not isinstance(payload, dict):
        return False, []
    dialog = payload.get("dialog")
    if not isinstance(dialog, list) or not dialog:
        return False, []
    required_media_field = (
        "vibe"
        if str(media_selection_mode or "").strip().lower() == "semantic"
        else "sprite"
    )
    validated: list[dict[str, Any]] = []
    pending_outfit = PendingOutfit()
    for item in dialog:
        cue = json_outfit_cue(item) if isinstance(item, dict) else None
        if cue is not None:
            pending_outfit.request(*cue)
            continue
        if not isinstance(item, dict) or not _REQUIRED_DIALOG_FIELDS.issubset(item):
            return False, []
        raw_speaker = str(item.get("character_name") or "").strip()
        name = normalize_character_name(raw_speaker)
        if name in _NON_MEDIA_SYSTEM_NAMES:
            media_required = False
            strict_non_empty = False
        elif name in _REQUIRED_MEDIA_SYSTEM_NAMES:
            media_required = True
            strict_non_empty = speaker_requires_media is not None
        elif speaker_requires_media is not None:
            eff = str(item.get("effect") or "").strip().upper()
            if eff == "LEAVE" and not str(item.get("speech") or "").strip():
                media_required = False
                strict_non_empty = False
            else:
                media_required = bool(speaker_requires_media(raw_speaker))
                strict_non_empty = True
        else:
            media_required = True
            strict_non_empty = False

        if media_required:
            if strict_non_empty:
                if not _has_non_empty_media_value(item, required_media_field):
                    return False, []
            elif required_media_field not in item:
                return False, []
        try:
            line = LLMDialogMessage.model_validate(item)
        except (TypeError, ValueError):
            return False, []
        outfit = pending_outfit.take(line.name, line.effect)
        validated.append(dict(item) if not outfit or line.outfit else {**item, "outfit": outfit})
    return bool(validated), validated


def has_valid_json_dialog_output(
    content: Any,
    *,
    media_selection_mode: str = "indexed",
    speaker_requires_media: Callable[[str], bool] | None = None,
) -> bool:
    """Return whether *content* is exactly one complete dialogue JSON object."""
    valid, _ = parse_and_validate_dialog_output(
        content,
        media_selection_mode=media_selection_mode,
        speaker_requires_media=speaker_requires_media,
    )
    return valid


def _validate_non_json_format(
    fmt: Any,
    content: str,
    *,
    media_selection_mode: str,
    speaker_requires_media: Callable[[str], bool] | None,
) -> bool:
    try:
        return bool(
            fmt.validate(
                content,
                media_selection_mode=media_selection_mode,
                speaker_requires_media=speaker_requires_media,
            )
        )
    except TypeError:
        try:
            return bool(fmt.validate(content, media_selection_mode=media_selection_mode))
        except TypeError:
            return bool(fmt.validate(content))


_SILENT_JSON_PAYLOADS: tuple[Any, ...] = ([], {}, {"dialog": []})
_SILENT_XML_RE = re.compile(
    r"(?:```(?:xml)?\s*)?(?:<dialog\s*/>|<dialog\s*>\s*(?:<silent\s*/>\s*)?</dialog\s*>|<silent\s*/>)\s*(?:```)?",
    re.IGNORECASE,
)
_SILENT_REPLIES: dict[str, str] = {DEFAULT_DIALOG_FORMAT_ID: '{"dialog": []}', XML_DIALOG_FORMAT_ID: "<silent/>"}


def silent_dialog_reply(format_id: str | None) -> str:
    """What a reply of this format looks like when it says nothing; ``""`` when there is no such form."""
    return _SILENT_REPLIES.get(str(format_id or DEFAULT_DIALOG_FORMAT_ID).strip().lower(), "")


def is_silent_dialog_output(content: Any, *, format_id: str | None = None) -> bool:
    """Return whether *content* deliberately says nothing.

    That is an empty reply in any format, an empty ``[]`` / ``{}`` / ``{"dialog": []}`` in the
    JSON format, and ``<silent/>`` or an empty ``<dialog>`` in the XML format. Only turns that may stay silent (optional
    host-initiated chatter) treat this as a finished reply rather than an error.
    """
    if not isinstance(content, str):
        return False
    text = content.strip()
    if not text:
        return True
    fmt_key = str(format_id or "").strip().lower()
    if fmt_key == XML_DIALOG_FORMAT_ID:
        return _SILENT_XML_RE.fullmatch(text) is not None
    if fmt_key and fmt_key != "json_v1":
        return False
    try:
        payload = json.loads(text)
    except (TypeError, ValueError):
        return False
    return any(payload == silent for silent in _SILENT_JSON_PAYLOADS)


def has_valid_dialog_output(
    content: Any,
    *,
    media_selection_mode: str = "indexed",
    speaker_requires_media: Callable[[str], bool] | None = None,
    format_id: str | None = None,
) -> bool:
    """Return whether *content* satisfies the active dialogue output format contract."""
    fmt_key = str(format_id or "").strip().lower()
    if fmt_key and fmt_key != "json_v1":
        if not isinstance(content, str):
            return False
        from core.messaging.formats.registry import resolve_dialog_format

        fmt = resolve_dialog_format(fmt_key)
        return _validate_non_json_format(
            fmt,
            content,
            media_selection_mode=media_selection_mode,
            speaker_requires_media=speaker_requires_media,
        )
    return has_valid_json_dialog_output(
        content,
        media_selection_mode=media_selection_mode,
        speaker_requires_media=speaker_requires_media,
    )
