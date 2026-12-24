"""What of a settled reply the user did not hear, for the note the next turn reads.

Only spoken lines count (a character's line or the narration); stage directions, options and
stats are not something the user hears. A line is unsaid when none of it was heard or when it was
cut off; a cut-off line is quoted in full, its heard fragments are the said tail. Text is quoted
as the model wrote it and stays untrusted: callers pass it on as data, never as a template.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from core.chat_history.playback_marks import SaidSegment, said_items
from core.messaging.dialog_tokens import SYSTEM_UI_SKIP, normalize_character_name
from core.messaging.playback_ledger import ReplyLine


def unsaid_reply_lines(
    content: str,
    *,
    format_id: str | None,
    history_turn_id: str,
    segments: Mapping[str, Sequence[SaidSegment]],
    completed: bool,
) -> tuple[ReplyLine | None, tuple[ReplyLine, ...]]:
    """``(said tail, unsaid lines)`` of ``content``; ``(None, ())`` when every line was heard."""
    said_tail: ReplyLine | None = None
    unsaid: list[ReplyLine] = []
    for item, said in said_items(
        content, format_id=format_id, history_turn_id=history_turn_id, segments=segments, completed=completed,
    ):
        speaker = str(item.name or "").strip()
        text = str(item.text or "").strip()
        if not text or normalize_character_name(speaker) in SYSTEM_UI_SKIP:
            continue
        if said != "":
            said_tail = ReplyLine(speaker, text if said is None else said)
        if said is not None:
            unsaid.append(ReplyLine(speaker, text))
    if not unsaid:
        return None, ()
    return said_tail, tuple(unsaid)


__all__ = ["unsaid_reply_lines"]
