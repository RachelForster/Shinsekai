"""The recent dialogue of a chat session as plain ``(speaker, text)`` lines.

This is the one place that decides what "the recent dialogue" is for readers that must not see
words the character has not said yet: the stage director (``recent_dialogue``) today, task
context later. Call :func:`read_recent_dialogue`; do not read the raw history yourself.

For now it reads the session's visible chat history: the user's own messages and the character
lines already shown on stage. Lines still waiting to be shown (the rest of a reply that is being
voiced) are not there yet. Playback settlement will swap the implementation behind this function
for "the user's words plus the assistant content confirmed as spoken"; callers stay unchanged.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any, NamedTuple

from application.chat.history.state import history_entry_stage_payload, is_user_history_entry
from core.chat_history.text import rendered_history_text

USER_SPEAKER = "user"
"""Speaker of the user's own lines (a fixed ASCII marker, never shown to the user)."""
RECENT_DIALOGUE_TURNS = 4
"""User messages to go back, so 3 to 5 exchanges reach the reader."""
RECENT_DIALOGUE_MAX_LINES = 12
RECENT_DIALOGUE_MAX_CHARS = 200
_SCAN_ROWS = 80


class DialogueLine(NamedTuple):
    speaker: str
    text: str


RecentDialogueReader = Callable[[Any], tuple[DialogueLine, ...]]
"""``reader(runtime) -> lines``, oldest first."""


def _shortened(text: str) -> str:
    clean = " ".join(str(text or "").split())
    if len(clean) <= RECENT_DIALOGUE_MAX_CHARS:
        return clean
    return clean[: RECENT_DIALOGUE_MAX_CHARS - 1].rstrip() + "…"


def _line_of(row: Any) -> DialogueLine | None:
    if not isinstance(row, str) or not row.strip():
        return None
    user = is_user_history_entry(row)
    payload = history_entry_stage_payload(row)
    if payload["isSystem"] and not user:
        return None  # notices, options, narration
    speaker = str(payload["speaker"] or "").strip()
    plain = rendered_history_text(row)
    if speaker and plain.startswith(speaker) and plain[len(speaker) : len(speaker) + 1] in ("\uff1a", ":"):
        plain = plain[len(speaker) + 1 :]
    text = _shortened(plain)
    if not text:
        return None
    return DialogueLine(USER_SPEAKER if user else speaker, text)


def read_recent_dialogue(
    runtime: Any,
    *,
    turns: int = RECENT_DIALOGUE_TURNS,
    max_lines: int = RECENT_DIALOGUE_MAX_LINES,
) -> tuple[DialogueLine, ...]:
    """The last few exchanges of ``runtime``'s session, oldest first; ``()`` when there are none."""
    history = getattr(getattr(runtime, "ui_update_manager", None), "chat_history", None)
    if not isinstance(history, Sequence) or isinstance(history, (str, bytes)):
        return ()
    rows = list(history)[-_SCAN_ROWS:]
    lines: list[DialogueLine] = []
    users = 0
    for row in reversed(rows):
        line = _line_of(row)
        if line is None:
            continue
        lines.append(line)
        if line.speaker == USER_SPEAKER:
            users += 1
        if users >= turns or len(lines) >= max_lines:
            break
    return tuple(reversed(lines))


__all__ = [
    "DialogueLine",
    "RECENT_DIALOGUE_MAX_CHARS",
    "RECENT_DIALOGUE_MAX_LINES",
    "RECENT_DIALOGUE_TURNS",
    "RecentDialogueReader",
    "USER_SPEAKER",
    "read_recent_dialogue",
]
