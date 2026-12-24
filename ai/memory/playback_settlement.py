"""Long-term memory learns a reply only once playback settled what of it was heard.

A dialog reply is stored pending (``_playbackPending``) the moment it is generated. Memory does
not buffer or extract from it then; once the turn settles, the reply as heard is fed back in as
if it had just been added, at its original history position. A reply nobody heard is never fed.

Two replies are extracted on their own instead, as they cannot wait in the buffer:

* one that automatic compaction folded away while it was still pending (``folded``): the
  compaction summary and the extraction run just before it (``before_compact``) read none of it,
  or only its provisional snapshot, and its ``turn_seq`` is already at or before the compaction
  anchor, so the next compaction would drop it from the buffer unextracted;
* one that an extraction passed by while it was pending (its ``turn_seq`` at or before the last
  extracted one, e.g. a later reply's periodic extraction): that extraction could not read it,
  since pending replies are never buffered, and the next one starts after it.

Only the heard text is ever given.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from core.chat_history.playback_marks import PLAYBACK_PENDING
from core.chat_history.text import history_payload_to_plain_text
from sdk.hooks import MessageAddedContext

MAX_REPLY_CHARS = 20000


def is_pending_reply(context: MessageAddedContext) -> bool:
    """True for an assistant reply whose playback has not settled yet: memory holds it back."""
    message = context.message or {}
    return str(context.role or "") == "assistant" and bool(message.get(PLAYBACK_PENDING))


def feed_settled_reply(
    hooks: Any, turn_seq: int | None, message: Mapping[str, Any], *, folded: bool = False,
) -> bool:
    """Feed ``message`` (the reply as heard) to ``hooks.message_added``; False when skipped."""
    content = message.get("content")
    if message.get(PLAYBACK_PENDING) or not isinstance(content, str) or not content.strip():
        return False
    with hooks._lock:
        passed = turn_seq is not None and int(turn_seq) <= int(hooks._last_extracted_seq or 0)
    if folded or passed:
        return _extract_alone(hooks, turn_seq, message, reason="folded" if folded else "late")
    hooks.message_added(
        MessageAddedContext(
            role="assistant",
            message=dict(message),
            messages=[],
            session_id=str(getattr(hooks, "session_id", "") or ""),
            turn_seq=turn_seq,
        )
    )
    with hooks._lock:  # a later user message may already be buffered; keep history order
        hooks._buffer.sort(key=lambda item: (item.get("turn_seq") is None, item.get("turn_seq") or 0))
    return True


def _extract_alone(hooks: Any, turn_seq: int | None, message: Mapping[str, Any], *, reason: str) -> bool:
    text = history_payload_to_plain_text([dict(message)], user_display_name="user").strip()
    text = text[:MAX_REPLY_CHARS].rstrip()
    if not text:
        return False
    seq = None if turn_seq is None else int(turn_seq)
    with hooks._lock:
        start = hooks._memory_mode_start_seq
        if seq is not None and start is not None and seq <= int(start):
            return False  # it belongs to the previous memory scope
        session_id, epoch = str(hooks.session_id or ""), hooks._rollback_epoch
    hooks._start_extraction(
        [{"role": "assistant", "content": text, "turn_seq": seq}],
        source=f"playback_{reason}:{seq if seq is not None else 'unknown'}",
        session_id=session_id,
        turn_seq=seq,
        epoch=epoch,
    )
    return True


__all__ = ["feed_settled_reply", "is_pending_reply"]
