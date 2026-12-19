"""SQLite store for isolated IM tables inside ``data/shinsekai.db``."""

from __future__ import annotations

from collections.abc import Callable
import json
import sqlite3
import time
from uuid import uuid4

from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores.im_models import (
    ImCompactCheckpoint,
    ImMessage,
    ImThread,
    UPSERT_IM_THREAD_SQL,
    checkpoint_from_row,
    ensure_im_tables,
    format_im_message_preview,
    message_from_row,
    normalize_im_thread,
    thread_from_row,
    thread_to_row_params,
)
from sdk.adapters.storage import BackendStatus


class SqliteImStore:
    """SQLite store managing isolated IM threads, messages, and compaction checkpoints."""

    def __init__(self, engine: SqliteEngine, *, name: str = "store.im_threads") -> None:
        self._engine = engine
        self._name = name

    @property
    def name(self) -> str:
        return self._name

    @property
    def revision(self) -> str:
        with self._engine.read_connection() as connection:
            try:
                row = connection.execute(
                    "SELECT revision FROM _catalog_meta WHERE table_name = 'im_threads'"
                ).fetchone()
            except sqlite3.OperationalError:
                return ""
            return str(row["revision"]) if row is not None else ""

    def migrate(self) -> None:
        with self._engine.write_connection() as connection:
            ensure_im_tables(connection)

    def status(self) -> BackendStatus:
        engine_status = self._engine.status()
        healthy = engine_status.healthy
        detail = engine_status.detail
        if healthy:
            try:
                with self._engine.read_connection() as connection:
                    threads = int(connection.execute("SELECT COUNT(*) FROM im_threads").fetchone()[0])
                    msgs = int(connection.execute("SELECT COUNT(*) FROM im_messages").fetchone()[0])
                    cps = int(
                        connection.execute("SELECT COUNT(*) FROM im_compact_checkpoints").fetchone()[0]
                    )
                detail = f"threads={threads} messages={msgs} checkpoints={cps}"
            except sqlite3.OperationalError as exc:
                healthy, detail = False, str(exc)
        return BackendStatus(
            name=self._name,
            kind="sqlite",
            location=engine_status.location,
            healthy=healthy,
            schema_version=engine_status.schema_version,
            detail=detail,
        )

    def close(self) -> None:
        return None

    def list_threads(self) -> tuple[ImThread, ...]:
        with self._engine.read_connection() as connection:
            rows = connection.execute(
                "SELECT * FROM im_threads ORDER BY updated_at DESC, id ASC"
            ).fetchall()
        return tuple(thread_from_row(row) for row in rows)

    def get_thread(self, thread_id: str) -> ImThread | None:
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return None
        with self._engine.read_connection() as connection:
            row = connection.execute(
                "SELECT * FROM im_threads WHERE id = ?",
                (clean_id,),
            ).fetchone()
        return None if row is None else thread_from_row(row)

    def create_thread(self, thread: ImThread) -> ImThread:
        clean = normalize_im_thread(thread)
        with self._engine.write_connection() as connection:
            self._insert_or_replace_thread(connection, clean)
            self._bump_revision_locked(connection)
        return clean

    def update_thread(
        self,
        thread_id: str,
        updater: Callable[[ImThread], ImThread],
    ) -> ImThread | None:
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return None
        with self._engine.write_connection() as connection:
            row = connection.execute(
                "SELECT * FROM im_threads WHERE id = ?",
                (clean_id,),
            ).fetchone()
            if row is None:
                return None
            current = thread_from_row(row)
            updated = normalize_im_thread(updater(current))
            if updated.id != clean_id:
                raise ValueError(f"Updated thread id {updated.id!r} != {clean_id!r}")
            self._insert_or_replace_thread(connection, updated)
            self._bump_revision_locked(connection)
            return updated

    def delete_thread(self, thread_id: str) -> bool:
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return False
        with self._engine.write_connection() as connection:
            cursor = connection.execute("DELETE FROM im_threads WHERE id = ?", (clean_id,))
            if not cursor.rowcount:
                return False
            self._bump_revision_locked(connection)
            return True

    def list_messages(
        self,
        thread_id: str,
        *,
        limit: int | None = None,
        after_seq: int | None = None,
    ) -> tuple[ImMessage, ...]:
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return ()
        where = "thread_id = ?"
        params: list[object] = [clean_id]
        if after_seq is not None and int(after_seq) > 0:
            where = "thread_id = ? AND seq > ?"
            params.append(int(after_seq))
        with self._engine.read_connection() as connection:
            if limit is not None and limit > 0:
                rows = connection.execute(
                    f"""
                    SELECT * FROM (
                        SELECT * FROM im_messages WHERE {where} ORDER BY seq DESC LIMIT ?
                    ) sub ORDER BY seq ASC
                    """,
                    (*params, int(limit)),
                ).fetchall()
            else:
                rows = connection.execute(
                    f"SELECT * FROM im_messages WHERE {where} ORDER BY seq ASC",
                    tuple(params),
                ).fetchall()
        return tuple(message_from_row(row) for row in rows)

    def append_message(
        self,
        thread_id: str,
        message: ImMessage,
        *,
        preview: str | None = None,
        increment_unread: bool = False,
    ) -> ImMessage:
        clean_thread_id = str(thread_id or "").strip()
        now = float(message.created_at or time.time())
        with self._engine.write_connection() as connection:
            thread_row = connection.execute(
                "SELECT id, unread_count FROM im_threads WHERE id = ?",
                (clean_thread_id,),
            ).fetchone()
            if thread_row is None:
                raise KeyError(f"IM thread not found: {clean_thread_id}")
            max_seq_row = connection.execute(
                "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM im_messages WHERE thread_id = ?",
                (clean_thread_id,),
            ).fetchone()
            next_seq = int(max_seq_row["max_seq"]) + 1
            stored = message.model_copy(
                update={
                    "thread_id": clean_thread_id,
                    "seq": next_seq,
                    "created_at": now,
                }
            )
            connection.execute(
                """
                INSERT INTO im_messages (
                    id, thread_id, seq, role, speaker, content, message_type,
                    voice_id, voice_url, voice_duration_ms, voice_read, attachments_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    stored.id,
                    stored.thread_id,
                    stored.seq,
                    stored.role,
                    stored.speaker,
                    stored.content,
                    stored.message_type,
                    stored.voice_id,
                    stored.voice_url,
                    int(stored.voice_duration_ms or 0),
                    1 if stored.voice_read else 0,
                    json.dumps(stored.attachments, ensure_ascii=False),
                    stored.created_at,
                ),
            )
            next_preview = (
                preview
                if preview is not None
                else format_im_message_preview(
                    stored.message_type, stored.content, stored.voice_duration_ms
                )
            )
            next_unread = int(thread_row["unread_count"] or 0) + (1 if increment_unread else 0)
            connection.execute(
                """
                UPDATE im_threads
                SET last_message_preview = ?, unread_count = ?, updated_at = ?
                WHERE id = ?
                """,
                (next_preview, next_unread, now, clean_thread_id),
            )
            self._bump_revision_locked(connection)
            return stored

    def mark_voice_read(self, thread_id: str, message_id: str) -> ImMessage | None:
        with self._engine.write_connection() as connection:
            cursor = connection.execute(
                "UPDATE im_messages SET voice_read = 1 WHERE thread_id = ? AND id = ?",
                (str(thread_id or "").strip(), str(message_id or "").strip()),
            )
            if not cursor.rowcount:
                return None
            row = connection.execute(
                "SELECT * FROM im_messages WHERE thread_id = ? AND id = ?",
                (str(thread_id or "").strip(), str(message_id or "").strip()),
            ).fetchone()
            return None if row is None else message_from_row(row)

    def mark_thread_read(self, thread_id: str) -> ImThread | None:
        return self.update_thread(
            thread_id,
            lambda item: item.model_copy(update={"unread_count": 0}),
        )

    def save_compact_checkpoint(
        self,
        thread_id: str,
        *,
        up_to_seq: int,
        rolling_summary: str,
        created_at: float | None = None,
    ) -> ImCompactCheckpoint:
        """Persist a rolling history summary anchor for ``thread_id``."""
        clean_id = str(thread_id or "").strip()
        summary = str(rolling_summary or "").strip()
        seq_anchor = int(up_to_seq)
        if seq_anchor <= 0:
            raise ValueError("ImCompactCheckpoint.up_to_seq must be positive")
        if not summary:
            raise ValueError("ImCompactCheckpoint.rolling_summary cannot be empty")
        now = float(created_at if created_at is not None else time.time())
        with self._engine.write_connection() as connection:
            exists = connection.execute(
                "SELECT 1 FROM im_threads WHERE id = ?",
                (clean_id,),
            ).fetchone()
            if exists is None:
                raise KeyError(f"IM thread not found: {clean_id}")
            cursor = connection.execute(
                """
                INSERT INTO im_compact_checkpoints (
                    thread_id, up_to_seq, rolling_summary, created_at
                ) VALUES (?, ?, ?, ?)
                """,
                (clean_id, seq_anchor, summary, now),
            )
            self._bump_revision_locked(connection)
            return ImCompactCheckpoint(
                id=int(cursor.lastrowid or 0),
                thread_id=clean_id,
                up_to_seq=seq_anchor,
                rolling_summary=summary,
                created_at=now,
            )

    def get_latest_compact_checkpoint(
        self,
        thread_id: str,
        *,
        max_seq: int | None = None,
    ) -> ImCompactCheckpoint | None:
        """Return the newest rolling compaction anchor for ``thread_id``."""
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return None
        with self._engine.read_connection() as connection:
            if max_seq is None:
                row = connection.execute(
                    """
                    SELECT * FROM im_compact_checkpoints
                    WHERE thread_id = ?
                    ORDER BY up_to_seq DESC, id DESC LIMIT 1
                    """,
                    (clean_id,),
                ).fetchone()
            else:
                row = connection.execute(
                    """
                    SELECT * FROM im_compact_checkpoints
                    WHERE thread_id = ? AND up_to_seq <= ?
                    ORDER BY up_to_seq DESC, id DESC LIMIT 1
                    """,
                    (clean_id, int(max_seq)),
                ).fetchone()
        return None if row is None else checkpoint_from_row(row)

    def list_compact_checkpoints(self, thread_id: str) -> tuple[ImCompactCheckpoint, ...]:
        """List all persisted compaction checkpoints for ``thread_id`` in ascending order."""
        clean_id = str(thread_id or "").strip()
        if not clean_id:
            return ()
        with self._engine.read_connection() as connection:
            rows = connection.execute(
                """
                SELECT * FROM im_compact_checkpoints
                WHERE thread_id = ?
                ORDER BY up_to_seq ASC, id ASC
                """,
                (clean_id,),
            ).fetchall()
        return tuple(checkpoint_from_row(row) for row in rows)

    def advance_memory_extracted_seq(self, thread_id: str, up_to_seq: int) -> int:
        """Advance the persisted memory-extraction sequence watermark monotonically."""
        clean_id = str(thread_id or "").strip()
        target_seq = int(up_to_seq)
        if not clean_id or target_seq <= 0:
            return 0
        with self._engine.write_connection() as connection:
            connection.execute(
                """
                UPDATE im_threads
                SET last_memory_extracted_seq = MAX(last_memory_extracted_seq, ?)
                WHERE id = ?
                """,
                (target_seq, clean_id),
            )
            row = connection.execute(
                "SELECT last_memory_extracted_seq FROM im_threads WHERE id = ?",
                (clean_id,),
            ).fetchone()
            if row is None:
                return 0
            self._bump_revision_locked(connection)
            return max(0, int(row["last_memory_extracted_seq"] or 0))

    def clear_messages(self, thread_id: str) -> int:
        clean_id = str(thread_id or "").strip()
        with self._engine.write_connection() as connection:
            cursor = connection.execute("DELETE FROM im_messages WHERE thread_id = ?", (clean_id,))
            connection.execute(
                "DELETE FROM im_compact_checkpoints WHERE thread_id = ?",
                (clean_id,),
            )
            connection.execute(
                """
                UPDATE im_threads
                SET last_message_preview = '', unread_count = 0, last_memory_extracted_seq = 0
                WHERE id = ?
                """,
                (clean_id,),
            )
            self._bump_revision_locked(connection)
            return int(cursor.rowcount or 0)

    def delete_messages_after(self, thread_id: str, after_seq: int) -> int:
        clean_id = str(thread_id or "").strip()
        cutoff = max(0, int(after_seq))
        with self._engine.write_connection() as connection:
            cursor = connection.execute(
                "DELETE FROM im_messages WHERE thread_id = ? AND seq > ?",
                (clean_id, cutoff),
            )
            connection.execute(
                "DELETE FROM im_compact_checkpoints WHERE thread_id = ? AND up_to_seq > ?",
                (clean_id, cutoff),
            )
            connection.execute(
                """
                UPDATE im_threads
                SET last_memory_extracted_seq = MIN(last_memory_extracted_seq, ?)
                WHERE id = ?
                """,
                (cutoff, clean_id),
            )
            self._refresh_thread_preview(connection, clean_id)
            self._bump_revision_locked(connection)
            return int(cursor.rowcount or 0)

    def delete_last_assistant_turn(self, thread_id: str) -> tuple[int, ImMessage | None]:
        """Remove trailing assistant messages up to the previous user turn and return that user message."""
        clean_id = str(thread_id or "").strip()
        with self._engine.write_connection() as connection:
            rows = connection.execute(
                "SELECT * FROM im_messages WHERE thread_id = ? ORDER BY seq ASC",
                (clean_id,),
            ).fetchall()
            messages = [message_from_row(r) for r in rows]
            last_user_idx = -1
            for idx in range(len(messages) - 1, -1, -1):
                if messages[idx].role == "user":
                    last_user_idx = idx
                    break
            if last_user_idx < 0:
                return 0, None
            trailing_ids = [
                msg.id
                for msg in messages[last_user_idx + 1 :]
                if msg.role == "assistant" and msg.message_type != "call_record"
            ]
            if trailing_ids:
                cutoff = max(0, int(messages[last_user_idx].seq))
                placeholders = ",".join("?" for _ in trailing_ids)
                connection.execute(
                    f"DELETE FROM im_messages WHERE thread_id = ? AND id IN ({placeholders})",
                    (clean_id, *trailing_ids),
                )
                connection.execute(
                    "DELETE FROM im_compact_checkpoints WHERE thread_id = ? AND up_to_seq > ?",
                    (clean_id, cutoff),
                )
                connection.execute(
                    """
                    UPDATE im_threads
                    SET last_memory_extracted_seq = MIN(last_memory_extracted_seq, ?)
                    WHERE id = ?
                    """,
                    (cutoff, clean_id),
                )
                self._refresh_thread_preview(connection, clean_id)
                self._bump_revision_locked(connection)
            return len(trailing_ids), messages[last_user_idx]

    @staticmethod
    def _refresh_thread_preview(connection: sqlite3.Connection, thread_id: str) -> None:
        tail = connection.execute(
            "SELECT message_type, content, voice_duration_ms FROM im_messages WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
            (thread_id,),
        ).fetchone()
        preview = (
            format_im_message_preview(tail["message_type"], tail["content"], tail["voice_duration_ms"])
            if tail is not None
            else ""
        )
        connection.execute(
            "UPDATE im_threads SET last_message_preview = ? WHERE id = ?",
            (preview, thread_id),
        )

    @staticmethod
    def _insert_or_replace_thread(connection: sqlite3.Connection, item: ImThread) -> None:
        connection.execute(UPSERT_IM_THREAD_SQL, thread_to_row_params(item))

    @staticmethod
    def _bump_revision_locked(connection: sqlite3.Connection) -> str:
        rev = uuid4().hex
        connection.execute(
            """
            INSERT INTO _catalog_meta(table_name, revision) VALUES ('im_threads', ?)
            ON CONFLICT(table_name) DO UPDATE SET revision = excluded.revision
            """,
            (rev,),
        )
        return rev


__all__ = ["SqliteImStore"]
