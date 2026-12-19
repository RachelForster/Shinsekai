"""Pure OneBot 12 extension helpers for ``shinsekai.stage_action`` segments."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

ONEBOT_STAGE_ACTION_SEGMENT_TYPE = "shinsekai.stage_action"

VALID_STAGE_EFFECT_MODES: frozenset[str] = frozenset(
    {
        "once",
        "loop",
        "stop",
        "ambient",
        "ambient_stop",
        "ambient_stop_all",
        "expose",
        "shelter",
        "leave",
    }
)


def _clean_str(value: Any, *, max_len: int = 512) -> str:
    return str(value or "").strip()[:max_len]


def _clean_pos_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None


def _clean_non_neg_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num if num >= 0 else None


def normalize_stage_effect_action(raw: Any) -> dict[str, Any] | None:
    """Validate and normalize a stage effect action payload."""
    if not isinstance(raw, Mapping):
        return None
    mode = _clean_str(raw.get("mode"), max_len=32).lower()
    if mode not in VALID_STAGE_EFFECT_MODES:
        return None
    out: dict[str, Any] = {"mode": mode}
    keyword = _clean_str(raw.get("keyword"), max_len=160)
    if keyword:
        out["keyword"] = keyword
    audio_url = _clean_str(raw.get("audio_url"), max_len=1024)
    if audio_url:
        out["audio_url"] = audio_url
    image_url = _clean_str(raw.get("image_url"), max_len=1024)
    if image_url:
        out["image_url"] = image_url
    image_duration_ms = _clean_pos_int(raw.get("image_duration_ms"))
    if image_duration_ms is not None:
        out["image_duration_ms"] = image_duration_ms
    ambient_key = _clean_str(raw.get("ambient_key"), max_len=160)
    if ambient_key:
        out["ambient_key"] = ambient_key
    ambient_url = _clean_str(raw.get("ambient_url"), max_len=1024)
    if ambient_url:
        out["ambient_url"] = ambient_url
    raw_layer = _clean_str(raw.get("ambient_layer"), max_len=16).lower()
    if raw_layer in {"back", "front"}:
        out["ambient_layer"] = raw_layer
    ambient_audio_url = _clean_str(raw.get("ambient_audio_url"), max_len=1024)
    if ambient_audio_url:
        out["ambient_audio_url"] = ambient_audio_url
    return out


def normalize_stage_action_data(raw: Any) -> dict[str, Any] | None:
    """Validate and normalize ``shinsekai.stage_action`` segment data."""
    if not isinstance(raw, Mapping):
        return None
    out: dict[str, Any] = {}
    speaker = _clean_str(raw.get("speaker"), max_len=120)
    if speaker:
        out["speaker"] = speaker
    sprite_index = _clean_non_neg_int(raw.get("sprite_index"))
    if sprite_index is not None:
        out["sprite_index"] = sprite_index
    motion = _clean_str(raw.get("motion"), max_len=48).lower()
    if motion:
        out["motion"] = motion
    motion_duration_ms = _clean_pos_int(raw.get("motion_duration_ms"))
    if motion_duration_ms is not None:
        out["motion_duration_ms"] = motion_duration_ms
    background_path = _clean_str(raw.get("background_path"), max_len=1024)
    if background_path:
        out["background_path"] = background_path
    background_transition = _clean_str(raw.get("background_transition"), max_len=48).lower()
    if background_transition:
        out["background_transition"] = background_transition
    effect = normalize_stage_effect_action(raw.get("effect"))
    if effect is not None:
        out["effect"] = effect
    raw_leaves = raw.get("leave_speakers")
    if isinstance(raw_leaves, Sequence) and not isinstance(raw_leaves, (str, bytes)):
        leaves = []
        seen: set[str] = set()
        for entry in raw_leaves:
            clean = _clean_str(entry, max_len=120)
            if clean and clean not in seen:
                seen.add(clean)
                leaves.append(clean)
        if leaves:
            out["leave_speakers"] = leaves

    has_action = any(
        key in out
        for key in ("sprite_index", "motion", "background_path", "background_transition", "effect", "leave_speakers")
    )
    return out if has_action else None


def make_stage_action_segment(data: Mapping[str, Any]) -> dict[str, Any] | None:
    """Build a normalized ``shinsekai.stage_action`` segment or ``None`` if empty."""
    normalized = normalize_stage_action_data(data)
    if normalized is None:
        return None
    return {"type": ONEBOT_STAGE_ACTION_SEGMENT_TYPE, "data": normalized}


def find_stage_action_segment(segments: Sequence[Mapping[str, Any]]) -> dict[str, Any] | None:
    """Return the first valid ``shinsekai.stage_action`` segment in ``segments``."""
    for seg in segments:
        if str(seg.get("type") or "").strip().lower() != ONEBOT_STAGE_ACTION_SEGMENT_TYPE:
            continue
        normalized = normalize_stage_action_data(seg.get("data"))
        if normalized is not None:
            return {"type": ONEBOT_STAGE_ACTION_SEGMENT_TYPE, "data": normalized}
    return None


__all__ = [
    "ONEBOT_STAGE_ACTION_SEGMENT_TYPE",
    "VALID_STAGE_EFFECT_MODES",
    "find_stage_action_segment",
    "make_stage_action_segment",
    "normalize_stage_action_data",
    "normalize_stage_effect_action",
]
