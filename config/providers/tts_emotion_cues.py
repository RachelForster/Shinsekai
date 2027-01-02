"""How a TTS engine with expressive cues gets them: the cue style.

``emotion_cue_style`` picks what describes the emotion of a line: inline tags inside the
voiced text, short tone descriptions over spans of it, a short natural-language voice
instruction, or nothing. Which of them a voice can use depends on the engine and model, so an
engine lists the styles it allows and a saved style it cannot use falls to the first of them.

Doubao used to have two more switches, ``emotion_cue_two_step`` and ``stage_cue_motion`` (both default on).
They are gone; saved copies of them are dropped on read and Doubao works as if both were on.

Saved configs from before these keys had two booleans, ``enable_inline_tags`` and
``enable_voice_instruction``; they map to a style when the new key is missing.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

EMOTION_CUE_INLINE_TAGS = "inline_tags"
EMOTION_CUE_TONE_SEGMENTS = "tone_segments"
EMOTION_CUE_VOICE_INSTRUCTION = "voice_instruction"
EMOTION_CUE_OFF = "off"
EMOTION_CUE_STYLES: tuple[str, ...] = (
    EMOTION_CUE_INLINE_TAGS,
    EMOTION_CUE_TONE_SEGMENTS,
    EMOTION_CUE_VOICE_INSTRUCTION,
    EMOTION_CUE_OFF,
)
LEGACY_EMOTION_CUE_KEYS: tuple[str, ...] = ("enable_inline_tags", "enable_voice_instruction")
REMOVED_EMOTION_CUE_KEYS: tuple[str, ...] = ("emotion_cue_two_step", "stage_cue_motion")


def _flag(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def resolve_emotion_cue_style(
    style: Any = None,
    *,
    enable_inline_tags: Any = None,
    enable_voice_instruction: Any = None,
) -> str:
    """Return a known style: ``style`` itself, else the one the old switches meant.

    An old switch that was never saved counts as on, its old default.
    """
    clean = str(style or "").strip().lower()
    if clean in EMOTION_CUE_STYLES:
        return clean
    if enable_inline_tags is None or _flag(enable_inline_tags):
        return EMOTION_CUE_INLINE_TAGS
    if enable_voice_instruction is None or _flag(enable_voice_instruction):
        return EMOTION_CUE_VOICE_INSTRUCTION
    return EMOTION_CUE_OFF


def pick_emotion_cue_style(style: str, allowed: tuple[str, ...]) -> str:
    """``style`` when ``allowed`` has it, else the first allowed style (``off`` when none)."""
    if style in allowed:
        return style
    return allowed[0] if allowed else EMOTION_CUE_OFF


def migrate_emotion_cue_extras(bucket: Mapping[str, Any]) -> dict[str, Any]:
    """Replace the old switches in one provider's saved extras with ``emotion_cue_style`` and drop removed keys."""
    migrated = {key: value for key, value in bucket.items() if key not in REMOVED_EMOTION_CUE_KEYS}
    if not any(key in migrated for key in LEGACY_EMOTION_CUE_KEYS):
        return migrated
    if "emotion_cue_style" not in migrated:
        migrated["emotion_cue_style"] = resolve_emotion_cue_style(
            enable_inline_tags=migrated.get("enable_inline_tags"),
            enable_voice_instruction=migrated.get("enable_voice_instruction"),
        )
    for key in LEGACY_EMOTION_CUE_KEYS:
        migrated.pop(key, None)
    return migrated


__all__ = [
    "EMOTION_CUE_INLINE_TAGS",
    "EMOTION_CUE_OFF",
    "EMOTION_CUE_STYLES",
    "EMOTION_CUE_TONE_SEGMENTS",
    "EMOTION_CUE_VOICE_INSTRUCTION",
    "LEGACY_EMOTION_CUE_KEYS",
    "REMOVED_EMOTION_CUE_KEYS",
    "migrate_emotion_cue_extras",
    "pick_emotion_cue_style",
    "resolve_emotion_cue_style",
]
