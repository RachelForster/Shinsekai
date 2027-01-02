"""Sprite layout, framing, and per-line character motion extraction for VN export."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
import math
import re
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

from config.config_manager import character_name_key
from core.chat_history.identity import CHAT_TURN_ID, DialogIdentities
from core.chat_history.models import is_compact_summary_message
from core.chat_history.text import parse_assistant_dialog_content
from core.messaging.dialog_tokens import match_scene_name
from core.messaging.stage_effects import (
    character_motion_duration_ms,
    normalize_character_motion,
)
from sdk.messages import LLMDialogMessage

_SPRITE_ID_RE = re.compile(r"^[0-9]{1,9}$")
_DEFAULT_SCALE_KEY = "__default__"


def _clamp_finite(value: Any, fallback: float, lo: float, hi: float) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback
    return min(hi, max(lo, num))


def _normalize_asset_lookup(raw_ref: str) -> tuple[str, ...]:
    clean = str(raw_ref or "").strip()
    if not clean:
        return ()
    candidates = [clean]
    parsed = urlsplit(clean)
    if parsed.path == "/api/media":
        media_path = unquote((parse_qs(parsed.query).get("path") or [""])[0]).strip()
        if media_path:
            candidates.append(f"/api/media?path={media_path}")
            candidates.append(media_path.replace("\\", "/").lstrip("./"))
    else:
        candidates.append(clean.replace("\\", "/").lstrip("./"))
    return tuple(dict.fromkeys(c for c in candidates if c))


@dataclass(frozen=True, slots=True)
class VnSpriteLayout:
    """Normalized live-stage sprite scale, framing, and global offset settings."""

    sprite_scales: dict[str, float] = field(default_factory=dict)
    sprite_framings: dict[str, dict[str, float]] = field(default_factory=dict)
    sprite_offset_x: float = 0.0
    sprite_offset_y: float = 0.0


def normalize_vn_sprite_layout(raw: Mapping[str, Any] | None) -> VnSpriteLayout:
    """Validate and clamp runtime sprite layout overrides from the frontend."""
    if not isinstance(raw, Mapping):
        return VnSpriteLayout()

    scales: dict[str, float] = {}
    raw_scales = raw.get("spriteScales")
    if isinstance(raw_scales, Mapping):
        for key, val in raw_scales.items():
            clean_key = str(key or "").strip()
            if not clean_key:
                continue
            scales[clean_key] = _clamp_finite(val, 1.0, 0.0, 3.0)

    framings: dict[str, dict[str, float]] = {}
    raw_framings = raw.get("spriteFramings")
    if isinstance(raw_framings, Mapping):
        for key, val in raw_framings.items():
            clean_key = str(key or "").strip()
            if not clean_key or not isinstance(val, Mapping):
                continue
            ratio = _clamp_finite(val.get("heightRatio"), 1.0, 0.2, 1.0)
            pos = _clamp_finite(val.get("verticalPosition"), 0.0, -1.0, 1.0)
            normalized = {"heightRatio": ratio, "verticalPosition": pos}
            framings[clean_key] = normalized
            if clean_key.startswith("asset:"):
                for alt in _normalize_asset_lookup(clean_key[len("asset:") :]):
                    framings.setdefault(f"asset:{alt}", normalized)

    offset_x = round(_clamp_finite(raw.get("spriteOffsetX"), 0.0, -240.0, 240.0), 2)
    offset_y = round(_clamp_finite(raw.get("spriteOffsetY"), 0.0, -240.0, 240.0), 2)
    return VnSpriteLayout(
        sprite_scales=scales,
        sprite_framings=framings,
        sprite_offset_x=offset_x,
        sprite_offset_y=offset_y,
    )


def _lookup_sprite_scale(layout: VnSpriteLayout, sp: Mapping[str, Any]) -> float:
    char_name = str(sp.get("characterName") or "").strip()
    label = str(sp.get("label") or "").strip()
    sp_id = str(sp.get("id") or "").strip()
    for candidate in (
        char_name,
        label,
        character_name_key(char_name) if char_name else "",
        sp_id,
        _DEFAULT_SCALE_KEY,
    ):
        if candidate and candidate in layout.sprite_scales:
            return layout.sprite_scales[candidate]
    return 1.0


def _lookup_sprite_framing(
    layout: VnSpriteLayout, sp: Mapping[str, Any]
) -> dict[str, float] | None:
    if not layout.sprite_framings:
        return None
    char_name = str(sp.get("characterName") or sp.get("label") or "").strip()
    keys: list[str] = []
    identity = str(sp.get("identityKey") or "").strip()
    if identity:
        keys.append(identity)
    if char_name:
        keys.append(f"character:{character_name_key(char_name)}")
    for field in ("modelUrl", "path", "url"):
        raw_ref = str(sp.get(field) or "").strip()
        for alt in _normalize_asset_lookup(raw_ref):
            keys.append(f"asset:{alt}")
    sp_id = str(sp.get("id") or "").strip()
    if sp_id:
        keys.append(f"sprite:{sp_id}")
    if char_name:
        keys.extend((char_name, character_name_key(char_name)))
    if sp_id:
        keys.append(sp_id)
    for key in keys:
        framing = layout.sprite_framings.get(key)
        if framing is not None and framing.get("heightRatio", 1.0) < 1.0:
            return dict(framing)
    return None


def apply_vn_sprite_layout(
    sprites: list[dict[str, Any]],
    *,
    state: Any,
    layout: VnSpriteLayout,
) -> list[dict[str, Any]]:
    """Apply current character ``sprite_scale``, runtime scales, and framing."""
    config_manager = getattr(state, "config_manager", None)
    get_char = getattr(config_manager, "get_character_by_name", None)
    updated: list[dict[str, Any]] = []
    for raw_sp in sprites:
        if not isinstance(raw_sp, dict):
            continue
        sp = dict(raw_sp)
        char_name = str(sp.get("characterName") or sp.get("label") or "").strip()
        base_scale = 1.0 if sp.get("scale") is None else float(sp["scale"])
        if callable(get_char) and char_name:
            character = get_char(char_name)
            if character is not None:
                raw_char_scale = getattr(character, "sprite_scale", None)
                if raw_char_scale is not None:
                    base_scale = _clamp_finite(raw_char_scale, base_scale, 0.0, 3.0)
                if not sp.get("identityKey"):
                    sp["identityKey"] = f"character:{character_name_key(char_name)}"
        runtime_scale = _lookup_sprite_scale(layout, sp)
        sp["scale"] = round(base_scale * runtime_scale, 4)
        framing = _lookup_sprite_framing(layout, sp)
        if framing is not None:
            sp["framing"] = framing
        updated.append(sp)
    return updated


def _normalize_sprite_index(raw_id: Any) -> str:
    text = str(raw_id or "").strip()
    if _SPRITE_ID_RE.fullmatch(text):
        num = int(text)
        if num >= 1:
            return str(num)
    return ""


def extract_dialog_sprite_hints(
    raw_messages: list[Any],
) -> tuple[dict[str, dict[str, str]], dict[tuple[str, str], dict[str, str]]]:
    """Index per-line sprite, effect, and motion hints from saved dialog turns."""
    by_id: dict[str, dict[str, str]] = {}
    by_text: dict[tuple[str, str], dict[str, str] | None] = {}
    active_sprites: dict[str, str] = {}
    identities = DialogIdentities()

    for message in raw_messages:
        if not isinstance(message, dict):
            continue
        role = str(message.get("role") or "").strip()
        if role == "user":
            if is_compact_summary_message(message):
                continue
            identities = DialogIdentities(str(message.get(CHAT_TURN_ID) or ""))
            continue
        if role != "assistant":
            continue
        explicit_turn_id = str(message.get(CHAT_TURN_ID) or "")
        if explicit_turn_id and explicit_turn_id != identities.turn_id:
            identities = DialogIdentities(explicit_turn_id)
        for item in parse_assistant_dialog_content(message.get("content", "")):
            try:
                dialog = LLMDialogMessage.model_validate(item)
            except (TypeError, ValueError):
                continue
            identity = identities.next(item)
            speaker = dialog.name.strip()
            text = (dialog.text or "").strip()
            if match_scene_name(speaker):
                active_sprites.clear()
                continue
            speaker_key = character_name_key(speaker) if speaker else ""
            explicit_id = _normalize_sprite_index(dialog.asset_id)
            if explicit_id and speaker_key:
                active_sprites[speaker_key] = explicit_id
            effective_id = explicit_id or active_sprites.get(speaker_key, "")
            effect = str(dialog.effect or "").strip()
            motion = normalize_character_motion(getattr(dialog, "motion", ""))
            if effect.upper() == "LEAVE" and speaker_key:
                active_sprites.pop(speaker_key, None)
            if not effective_id and not effect and not motion:
                continue
            payload = {"asset_id": effective_id, "effect": effect, "motion": motion}
            if identity:
                by_id[identity] = payload
            if speaker_key and text:
                key = (speaker_key, text)
                if key not in by_text:
                    by_text[key] = payload
                elif by_text[key] != payload:
                    by_text[key] = None

    return by_id, {k: v for k, v in by_text.items() if v is not None}


def resolve_entry_sprite_motions(
    *,
    role: str,
    speaker: str,
    frame: Mapping[str, Any] | None,
    sprite_hint: Mapping[str, str] | None,
) -> tuple[dict[str, Any], ...]:
    """Return normalized per-entry character motion directives for VN export."""
    if role != "assistant" or not speaker.strip():
        return ()
    frame_msg = frame.get("message") if isinstance(frame, Mapping) else None
    raw_motion = (
        frame_msg.get("motion")
        if isinstance(frame_msg, Mapping) and frame_msg.get("motion")
        else (sprite_hint or {}).get("motion")
    )
    motion = normalize_character_motion(raw_motion)
    if not motion:
        return ()
    return (
        {
            "characterName": speaker.strip(),
            "motion": motion,
            "durationMs": character_motion_duration_ms(motion),
        },
    )


__all__ = [
    "VnSpriteLayout",
    "apply_vn_sprite_layout",
    "extract_dialog_sprite_hints",
    "normalize_vn_sprite_layout",
    "resolve_entry_sprite_motions",
]
