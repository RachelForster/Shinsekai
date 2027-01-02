"""Action notes of a line: what the character does while speaking, meant for the stage director.

A reply gives a note in its own slot (``stage_note``, written ``act="..."``) or, as models like to,
as a bracket in front of the words: ``（轻轻叹气）今天辛苦啦。``. Only a bracket at the very start of a
line is a note; one inside the words (``（181.3KB）``) is something the character says and stays.
"""

from __future__ import annotations

from collections.abc import Mapping
import re
from typing import Any

from core.messaging.dialog_tokens import CHOICE_ALIASES, SYSTEM_HISTORY_NAMES, normalize_character_name
from sdk.messages import LLMDialogMessage

STAGE_NOTES_HIDDEN = "_stageNotesHidden"
"""Marks a stored reply whose leading notes were not shown on the stage, so its history row hides them too."""

MAX_SHORT_NOTE_CHARS = 12

_NOT_CHARACTERS = SYSTEM_HISTORY_NAMES | CHOICE_ALIASES
_LEADING_NOTE_RE = re.compile(r"\s*(?:（([^（）]*)）|\(([^()]*)\))\s*")
_CLAUSE_END_RE = re.compile(r"[，,。.；;、！!？?…\n]")
_BRACKETS_RE = re.compile(r"[（）()*]+")


def split_leading_note(text: str | None) -> tuple[str, str]:
    """``(note, words)``: the brackets ``text`` starts with, joined, and the rest of it."""
    value = str(text or "")
    notes: list[str] = []
    position = 0
    while (match := _LEADING_NOTE_RE.match(value, position)) is not None:
        note = (match.group(1) or match.group(2) or "").strip()
        if note:
            notes.append(note)
        position = match.end()
    return "，".join(notes), value[position:] if position else value


def visible_words(text: str | None) -> str:
    """``text`` without its leading note; a line that is nothing but a note stays as it is."""
    _note, words = split_leading_note(text)
    return words if words.strip() else str(text or "")


def shown_speech(message: Mapping[str, Any], speaker: str, speech: str) -> str:
    """``speech`` of a stored reply as the stage showed it: without its leading note when the reply says so."""
    if not message.get(STAGE_NOTES_HIDDEN) or normalize_character_name(speaker) in _NOT_CHARACTERS:
        return speech
    return visible_words(speech)


def clean_note(note: str | None) -> str:
    """One line without brackets or asterisks: a bracket inside would cut the note short when it is read."""
    return " ".join(_BRACKETS_RE.sub(" ", str(note or "")).split())


def line_with_note(message: LLMDialogMessage) -> str:
    """The line as the director reads it: its note in brackets, then the words."""
    note = clean_note(message.stage_note)
    words = str(message.text or "")
    return f"（{note}）{words}" if note else words


def take_leading_note(message: LLMDialogMessage) -> LLMDialogMessage:
    """``message`` with a bracket in front of its words moved to ``stage_note``.

    A line that is nothing but a note is left as written: with its words gone there would be
    nothing to show for it.
    """
    note, words = split_leading_note(message.text)
    if not note or not words.strip():
        return message
    known = clean_note(message.stage_note)
    merged = "，".join(part for part in (known, clean_note(note)) if part)
    return message.model_copy(update={"text": words, "stage_note": merged})


def short_note(note: str | None) -> str:
    """The first clause of ``note``; empty when even that is long (half a phrase would read as broken)."""
    for clause in _CLAUSE_END_RE.split(clean_note(note)):
        if clause.strip():
            return clause.strip() if len(clause.strip()) <= MAX_SHORT_NOTE_CHARS else ""
    return ""


__all__ = [
    "MAX_SHORT_NOTE_CHARS",
    "STAGE_NOTES_HIDDEN",
    "clean_note",
    "line_with_note",
    "short_note",
    "shown_speech",
    "split_leading_note",
    "take_leading_note",
    "visible_words",
]
