"""Outfit changes a model writes on their own instead of on the line they belong to.

Models sometimes write a change of their own before a line, such as
``<switch_outfit name="…"/>``, ``{"switch_outfit": "…"}`` or ``switch_outfit "…"``,
instead of the line's ``outfit``. The three dialogue formats read such a cue the
same way: it dresses the next line of the character it names (of any character
when it names none), once; a line that names an outfit of its own keeps it.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sdk.messages import LLMDialogMessage
from core.messaging.dialog_tokens import (
    CHOICE_ALIASES,
    SYSTEM_HISTORY_NAMES,
    normalize_character_name,
)

OUTFIT_CUES: frozenset[str] = frozenset({"switch_outfit", "change_outfit", "set_outfit", "outfit"})
"""Names of a cue: an XML tag, a JSON key or ``type``, or a Ren'Py statement."""

OUTFIT_KEYS: tuple[str, ...] = ("outfit", "sprite_group", "group", "to", "name", "value")
CHARACTER_KEYS: tuple[str, ...] = ("char", "character", "character_name", "speaker", "who")
_KIND_KEYS = ("type", "action", "command", "tag")
_LINE_KEYS = ("speech", "text", "vibe", "effect", "motion", "transition", "translate")
_NOT_A_CHARACTER = SYSTEM_HISTORY_NAMES | CHOICE_ALIASES


def first_value(fields: Mapping[str, Any], keys: tuple[str, ...]) -> str:
    """The first non-empty text value among ``keys``."""
    for key in keys:
        value = fields.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def _is_line(item: Mapping[str, Any]) -> bool:
    """Whether a JSON item carries words or a stage change of a line, which a cue never does."""
    if first_value(item, _LINE_KEYS):
        return True
    sprite = item.get("sprite")
    return sprite is not None and str(sprite).strip() not in ("", "-1")


def json_outfit_cue(item: Mapping[str, Any]) -> tuple[str, str] | None:
    """``(outfit, character)`` when a JSON dialogue item is an outfit cue and not a line."""
    if not isinstance(item, Mapping) or _is_line(item):
        return None
    for key in ("switch_outfit", "change_outfit", "set_outfit"):
        if key in item:
            outfit = item[key] if isinstance(item[key], str) else ""
            return outfit.strip(), first_value(item, CHARACTER_KEYS + ("name",))
    if first_value(item, _KIND_KEYS).lower() in OUTFIT_CUES:
        return first_value(item, OUTFIT_KEYS), first_value(item, CHARACTER_KEYS)
    if "character_name" not in item and "name" not in item and first_value(item, ("outfit", "sprite_group")):
        return first_value(item, ("outfit", "sprite_group")), first_value(item, CHARACTER_KEYS)
    return None


class PendingOutfit:
    """Outfits that cues asked for, each waiting for the next line it dresses."""

    def __init__(self) -> None:
        self._by_character: dict[str, str] = {}

    def request(self, outfit: str, character: str = "") -> None:
        """Note a cue; a later cue for the same character replaces it. An empty outfit is ignored."""
        outfit = str(outfit or "").strip()
        if outfit:
            self._by_character[str(character or "").strip()] = outfit

    def take(self, name: str | None, effect: str | None = "") -> str:
        """The outfit waiting for a line of ``name``, now used up; ``""`` for none or a system line."""
        speaker = str(name or "").strip()
        if not self._by_character or not speaker or str(effect or "").strip().upper() == "LEAVE":
            return ""
        if normalize_character_name(speaker) in _NOT_A_CHARACTER:
            return ""
        for key in (speaker, ""):
            if key in self._by_character:
                return self._by_character.pop(key)
        return ""

    def dress(self, message: LLMDialogMessage) -> LLMDialogMessage:
        """``message`` wearing the outfit a cue asked for, unless it names its own."""
        outfit = self.take(message.name, message.effect)
        if not outfit or str(message.outfit or "").strip():
            return message
        return message.model_copy(update={"outfit": outfit})


__all__ = [
    "CHARACTER_KEYS",
    "OUTFIT_CUES",
    "OUTFIT_KEYS",
    "PendingOutfit",
    "first_value",
    "json_outfit_cue",
]
