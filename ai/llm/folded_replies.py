"""Pending dialog replies that automatic compaction folded away before their playback settled.

Compaction reads a pending reply only as far as it was heard (``said_message_view``): not at all,
or as its provisional snapshot. Compaction itself is unchanged: it does not wait for playback, the
summary is not rewritten and the reply does not come back into the model's history. What this keeps
is each folded reply and what compaction read of it, until its settlement arrives, so that the
settlement can still mark its stored row as heard and report what was heard. A reply heard beyond
what compaction read is reported ``folded``: long-term memory has not learned that part yet.

Kept in memory only and forgotten when the history is replaced (load, revert, reroll, clear); a
stored row that no longer holds the same pending reply (reverted or rewritten meanwhile) is left
alone and reported as not found.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
import copy
from dataclasses import dataclass
import threading
from typing import Any

from core.chat_history.identity import CHAT_OUTPUT_FORMAT, CHAT_TURN_ID
from core.chat_history.playback_marks import PLAYBACK_PENDING, PLAYBACK_SPOKEN, SettledReply

MAX_FOLDED_REPLIES = 32


@dataclass(frozen=True, slots=True)
class FoldedReply:
    """A pending reply as it was when compaction folded it, and what compaction read of it."""

    seq: int | None
    message: Mapping[str, Any]
    read_as: str
    """What the compaction prompt read of the reply: its provisional snapshot, or ``""``."""


class FoldedReplies:
    """Thread-safe record of folded pending replies, by ``_chatTurnId`` (the most recent few)."""

    def __init__(self, limit: int = MAX_FOLDED_REPLIES) -> None:
        self._lock = threading.Lock()
        self._limit = max(1, int(limit))
        self._replies: OrderedDict[str, FoldedReply] = OrderedDict()

    def note(
        self,
        before: Sequence[Any],
        after: Sequence[Any],
        seq_of: Callable[[Mapping[str, Any]], int | None],
    ) -> None:
        """Keep every pending reply of ``before`` that compaction left out of ``after``."""
        kept = {id(message) for message in after}
        folded = [
            message for message in before
            if id(message) not in kept and isinstance(message, Mapping)
            and message.get("role") == "assistant" and message.get(PLAYBACK_PENDING)
            and str(message.get(CHAT_TURN_ID) or "").strip()
        ]
        if not folded:
            return
        records = [
            (
                str(message[CHAT_TURN_ID]).strip(),
                FoldedReply(seq_of(message), copy.deepcopy(dict(message)), str(message.get(PLAYBACK_SPOKEN) or "")),
            )
            for message in folded
        ]
        with self._lock:
            for turn_id, record in records:
                self._replies[turn_id] = record
                self._replies.move_to_end(turn_id)
            while len(self._replies) > self._limit:
                self._replies.popitem(last=False)

    def take(self, history_turn_id: str) -> FoldedReply | None:
        with self._lock:
            return self._replies.pop(str(history_turn_id or "").strip(), None)

    def clear(self) -> None:
        with self._lock:
            self._replies.clear()


def settle_folded_reply(
    record: FoldedReply,
    said_content: Callable[[str, str | None], str],
    *,
    store: Any,
    branch_id: str,
    rewrite: Callable[[int, dict[str, Any]], Any] | None,
) -> SettledReply | None:
    """Settle a folded reply: mark its stored row as heard and report what was heard.

    ``None`` when the stored row no longer holds this pending reply (the history changed).
    """
    turn_id = record.message.get(CHAT_TURN_ID)
    if store is not None and record.seq:
        rows = store.list_turns(branch_id=branch_id, after_seq=int(record.seq) - 1, up_to_seq=int(record.seq))
        row = dict(rows[-1].raw_message) if rows else {}
        if row.get(CHAT_TURN_ID) != turn_id or not row.get(PLAYBACK_PENDING):
            return None
    content = str(record.message.get("content") or "")
    said = str(said_content(content, record.message.get(CHAT_OUTPUT_FORMAT)) or "")
    updated = {k: v for k, v in record.message.items() if k not in (PLAYBACK_PENDING, PLAYBACK_SPOKEN)}
    if said != content:
        updated[PLAYBACK_SPOKEN] = said
    if record.seq and callable(rewrite):
        rewrite(int(record.seq), updated)
    return SettledReply(
        turn_seq=record.seq,
        said_content=said,
        message=updated,
        folded=bool(said.strip()) and said != record.read_as,
    )


__all__ = ["FoldedReplies", "FoldedReply", "MAX_FOLDED_REPLIES", "settle_folded_reply"]
