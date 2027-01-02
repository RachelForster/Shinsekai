"""Rewrite the stored message of one existing history row, in place (playback settlement only).

Settlement changes nothing a reader of the transcript sees: the row keeps its seq, branch, turn
id, role, speaker, rendered text and voice; only ``raw_message_json`` gains or loses the playback
marks. Kept apart from the session store so the store's append/sync contract stays unchanged.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
import json
from typing import Any

from core.chat_history.in_memory import InMemorySessionStore
from core.chat_history.models import strip_internal_message_keys
from core.chat_history.sqlite_session_store import SqliteSessionStore


def rewrite_turn_message(
    store: Any,
    *,
    seq: int,
    branch_id: str,
    message: Mapping[str, Any],
) -> bool:
    """Store ``message`` as row ``seq`` of ``branch_id``; False when no such row exists."""
    branch = str(branch_id or "main").strip() or "main"
    clean = strip_internal_message_keys(message)
    if isinstance(store, SqliteSessionStore):
        payload = json.dumps(clean, ensure_ascii=False, separators=(",", ":"))
        with store._write_lock:
            with store._pool._borrow_conn() as conn:
                cursor = conn.execute(
                    "UPDATE turns SET raw_message_json = ? WHERE seq = ? AND branch_id = ?",
                    (payload, int(seq), branch),
                )
                conn.commit()
                return cursor.rowcount > 0
    if isinstance(store, InMemorySessionStore):
        with store._lock:
            for index, turn in enumerate(store._turns):
                if turn.seq == int(seq) and turn.branch_id == branch:
                    store._turns[index] = replace(turn, raw_message=clean)
                    return True
    return False


__all__ = ["rewrite_turn_message"]
