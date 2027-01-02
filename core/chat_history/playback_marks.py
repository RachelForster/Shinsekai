"""Model-facing view of assistant replies: only what playback confirmed the user heard.

A dialog reply is stored the moment it is generated, with ``_playbackPending``. Its ``content``
always keeps the text that was written and shown, so the transcript, replay and export do not
change. What the model reads back (the next request, compaction, memory) is the *said* view:

* a pending reply with no snapshot yet is left out (nothing of it is confirmed);
* a reply with ``_playbackSpoken`` is read as that text; ``""`` means nothing of it was said;
* a settled reply that was said in full carries neither key and is read as it is.

Leaving a reply out can put two user messages next to each other; only around a reply this view
left out are they merged (text only), keeping the later message's fields.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from core.chat_history.identity import DialogIdentities
from core.messaging.formats.registry import parse_dialog_content, resolve_dialog_format
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID
from sdk.messages import LLMDialogMessage

PLAYBACK_PENDING = "_playbackPending"
PLAYBACK_SPOKEN = "_playbackSpoken"
PLAYBACK_KEYS = (PLAYBACK_PENDING, PLAYBACK_SPOKEN)
ELLIPSIS = "…"


def is_marked(message: object) -> bool:
    return isinstance(message, Mapping) and any(key in message for key in PLAYBACK_KEYS)


def said_message_view(messages: list[Any]) -> list[Any]:
    """Return what the model may read of ``messages``; the same list when nothing is marked."""
    if not any(is_marked(message) for message in messages):
        return messages
    view: list[Any] = []
    after_dropped = False
    for message in messages:
        if not is_marked(message):
            if after_dropped and _mergeable_user(message) and view and _mergeable_user(view[-1]):
                merged = dict(message)
                merged["content"] = f"{view[-1]['content']}\n\n{message['content']}"
                view[-1] = merged
            else:
                view.append(message)
            after_dropped = False
            continue
        spoken = message.get(PLAYBACK_SPOKEN)
        if spoken is None and message.get(PLAYBACK_PENDING):
            after_dropped = True
            continue
        if spoken is not None and not str(spoken).strip():
            after_dropped = True
            continue
        said = {key: value for key, value in message.items() if key not in PLAYBACK_KEYS}
        if spoken is not None:
            said["content"] = str(spoken)
            said.pop("display_content", None)
        view.append(said)
        after_dropped = False
    return view


def _mergeable_user(message: object) -> bool:
    return (
        isinstance(message, Mapping)
        and message.get("role") == "user"
        and isinstance(message.get("content"), str)
    )


@dataclass(frozen=True, slots=True)
class SettledReply:
    """A stored reply after settlement: its row, what was said and the message as now stored.

    ``folded``: compaction folded the reply away while it was pending and read less of it than was
    heard in the end; the model's history no longer holds it and memory has not learned the rest.
    """

    turn_seq: int | None
    said_content: str
    message: Mapping[str, Any]
    folded: bool = False


@dataclass(frozen=True, slots=True)
class SaidSegment:
    """How one presented segment of a dialog item ended, as the rebuild needs it."""

    index: int
    said: bool
    final: bool = True
    text: str = ""


def _join(left: str, right: str) -> str:
    """Join two sentences: a space between Latin-script ones, nothing between CJK ones."""
    if left and right and left[-1].isascii() and right[0].isascii():
        return f"{left} {right}"
    return left + right


def said_line_text(segments: Sequence[SaidSegment]) -> str | None:
    """``None`` when the whole line was said, ``""`` when none of it, else the said fragments.

    A gap is shown with an ellipsis between fragments ("A…C"), a cut-off end with a trailing one.
    A said segment whose text is unknown cannot be quoted, so such a line counts as not said.
    """
    ordered = sorted(segments, key=lambda s: s.index)
    if not any(s.said for s in ordered):
        return ""
    final = next((s.index for s in ordered if s.final), None)
    if final is not None and [s.index for s in ordered] == list(range(final + 1)) and all(
        s.said for s in ordered
    ):
        return None
    if any(s.said and not s.text.strip() for s in ordered):
        return ""
    pieces: list[str] = []
    run = ""
    expected = 0
    for segment in ordered:
        gap = segment.index != expected
        expected = segment.index + 1
        if segment.said and not gap:
            run = _join(run, segment.text.strip())
            continue
        if run:
            pieces.append(run)
        run = segment.text.strip() if segment.said else ""
    if run:
        pieces.append(run)
    text = ELLIPSIS.join(pieces)
    if ordered[0].index != 0 or not ordered[0].said:
        text = ELLIPSIS + text
    if not ordered[-1].said or final is None or ordered[-1].index != final:
        text += ELLIPSIS
    return text


def said_items(
    content: str,
    *,
    format_id: str | None,
    history_turn_id: str,
    segments: Mapping[str, Sequence[SaidSegment]],
    completed: bool,
) -> list[tuple[LLMDialogMessage, str | None]]:
    """Each written item of ``content`` with what of it was said (as :func:`said_line_text`).

    Items are matched to ``segments`` by their durable dialog id. An item never presented with an
    id counts as said in full when the turn completed or when a later item was presented, else as
    not said.
    """
    items = parse_dialog_content(content, format_id=format_id)
    identities = DialogIdentities(history_turn_id)
    ids = [identities.next(item.model_dump(by_alias=True)) for item in items]
    last_presented = max((pos for pos, did in enumerate(ids) if did and did in segments), default=-1)
    outcomes: list[tuple[LLMDialogMessage, str | None]] = []
    for position, (item, dialog_id) in enumerate(zip(items, ids)):
        presented = segments.get(dialog_id) if dialog_id else None
        if presented:
            outcomes.append((item, said_line_text(presented)))
        else:
            outcomes.append((item, None if completed or position < last_presented else ""))
    return outcomes


def rebuild_said_content(
    content: str,
    *,
    format_id: str | None,
    history_turn_id: str,
    segments: Mapping[str, Sequence[SaidSegment]],
    completed: bool,
) -> str:
    """Rebuild ``content`` as the user heard it; ``content`` itself when all of it was said."""
    items = said_items(
        content, format_id=format_id, history_turn_id=history_turn_id, segments=segments, completed=completed,
    )
    if not items:
        return content if completed else ""
    kept = []
    changed = False
    for item, text in items:
        if text is None:
            kept.append(item)
        elif text:
            kept.append(item.model_copy(update={"text": text, "translate": ""}))
            changed = True
        else:
            changed = True
    if not changed:
        return content
    if not kept:
        return ""
    serialized = resolve_dialog_format(format_id).serialize(kept)
    if serialized is None:
        serialized = resolve_dialog_format(DEFAULT_DIALOG_FORMAT_ID).serialize(kept)
    return serialized or ""


__all__ = [
    "ELLIPSIS",
    "PLAYBACK_KEYS",
    "PLAYBACK_PENDING",
    "PLAYBACK_SPOKEN",
    "SaidSegment",
    "SettledReply",
    "is_marked",
    "rebuild_said_content",
    "said_items",
    "said_line_text",
    "said_message_view",
]
