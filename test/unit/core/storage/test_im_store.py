from __future__ import annotations

from pathlib import Path
import time

import pytest

from application.runtime.stores import build_app_stores
from core.storage import SqliteEngine, StorageLayout
from core.storage.migrations import MAIN_DB_MIGRATIONS
from core.storage.stores import ImMessage, ImThread, SqliteImStore


def test_im_store_persists_in_main_db_tables_and_isolates_from_conversations(tmp_path: Path) -> None:
    layout = StorageLayout(tmp_path)
    assert not hasattr(layout, "im_db_path")

    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert stores.main_db.schema_version() == MAIN_DB_MIGRATIONS[-1].version
        assert not (layout.data_dir / "im.db").exists()

        thread = stores.im_threads.create_thread(
            ImThread(
                id="im_001",
                title="Nanami DM",
                chat_type="dm",
                characters=["七海"],
                player_character="自设",
                template_id="daily.txt",
                template_name="Daily",
                voice_frequency="occasional",
                updated_at=time.time(),
            )
        )
        assert thread.id == "im_001"
        assert thread.memory_enabled is True
        assert stores.conversations.list_all() == ()
        assert layout.main_db_path.is_file()

        t_off = stores.im_threads.create_thread(
            ImThread(
                id="im_002",
                title="No Memory DM",
                chat_type="dm",
                characters=["七海"],
                memory_enabled=False,
                updated_at=time.time(),
            )
        )
        assert t_off.memory_enabled is False
        assert stores.im_threads.get_thread("im_002").memory_enabled is False

        user_msg = stores.im_threads.append_message(
            "im_001",
            ImMessage(id="m1", thread_id="im_001", role="user", speaker="自设", content="早安"),
        )
        ai_voice = stores.im_threads.append_message(
            "im_001",
            ImMessage(
                id="m2",
                thread_id="im_001",
                role="assistant",
                speaker="七海",
                content="早安呀~",
                message_type="voice",
                voice_id="imv_abc123",
                voice_duration_ms=2400,
                voice_read=False,
            ),
            increment_unread=True,
        )
        assert (user_msg.seq, ai_voice.seq) == (1, 2)
        assert user_msg.segments == [{"type": "text", "data": {"text": "早安"}}]
        assert ai_voice.segments == [
            {"type": "voice", "data": {"file_id": "imv_abc123", "read": False, "duration_ms": 2400, "text": "早安呀~"}}
        ]
        assert stores.im_threads.get_thread("im_001").unread_count == 1
        assert [m.id for m in stores.im_threads.list_messages("im_001", after_seq=1)] == ["m2"]

        read_msg = stores.im_threads.mark_voice_read("im_001", "m2")
        assert read_msg is not None and read_msg.voice_read is True
        assert read_msg.segments[0]["data"]["read"] is True

        cleared = stores.im_threads.mark_thread_read("im_001")
        assert cleared is not None and cleared.unread_count == 0

        deleted_count, prev_user = stores.im_threads.delete_last_assistant_turn("im_001")
        assert deleted_count == 1
        assert prev_user is not None and prev_user.id == "m1"
        assert [m.id for m in stores.im_threads.list_messages("im_001")] == ["m1"]
    finally:
        stores.close()


def test_im_compact_checkpoints_crud_truncation_and_cascade(tmp_path: Path) -> None:
    engine = SqliteEngine("main", tmp_path / "shinsekai.db", migrations=MAIN_DB_MIGRATIONS)
    store = SqliteImStore(engine)
    store.migrate()
    try:
        store.create_thread(ImThread(id="im_g1", title="Group", chat_type="group", characters=["A", "B"]))
        for idx in range(1, 7):
            role = "user" if idx % 2 == 1 else "assistant"
            speaker = "User" if role == "user" else "A"
            store.append_message(
                "im_g1",
                ImMessage(id=f"m{idx}", thread_id="im_g1", role=role, speaker=speaker, content=f"msg {idx}"),
            )

        with pytest.raises(ValueError, match="up_to_seq"):
            store.save_compact_checkpoint("im_g1", up_to_seq=0, rolling_summary="invalid")
        with pytest.raises(ValueError, match="empty"):
            store.save_compact_checkpoint("im_g1", up_to_seq=2, rolling_summary="   ")

        cp1 = store.save_compact_checkpoint("im_g1", up_to_seq=2, rolling_summary="First summary")
        cp2 = store.save_compact_checkpoint("im_g1", up_to_seq=4, rolling_summary="Second summary")
        assert [cp.id for cp in store.list_compact_checkpoints("im_g1")] == [cp1.id, cp2.id]
        assert store.get_latest_compact_checkpoint("im_g1") == cp2
        assert store.get_latest_compact_checkpoint("im_g1", max_seq=3) == cp1

        assert [m.seq for m in store.list_messages("im_g1", after_seq=4)] == [5, 6]

        # Truncating after seq=2 keeps <= 2 checkpoints and removes > 2 checkpoints & messages.
        assert store.delete_messages_after("im_g1", 2) == 4
        assert [cp.up_to_seq for cp in store.list_compact_checkpoints("im_g1")] == [2]
        assert [m.seq for m in store.list_messages("im_g1")] == [1, 2]

        # Removing trailing assistant turn deletes checkpoint at seq=2 since seq > 1.
        deleted_turn, prev_user = store.delete_last_assistant_turn("im_g1")
        assert deleted_turn == 1
        assert prev_user is not None and prev_user.seq == 1
        assert store.list_compact_checkpoints("im_g1") == ()

        store.save_compact_checkpoint("im_g1", up_to_seq=1, rolling_summary="Keep until cascade")
        assert "checkpoints=1" in store.status().detail

        assert store.delete_thread("im_g1") is True
        assert store.list_messages("im_g1") == ()
        assert store.list_compact_checkpoints("im_g1") == ()
        assert store.status().healthy is True
    finally:
        engine.close()


def test_im_memory_extracted_watermark_monotonic_rollback_and_defensive_alter(
    tmp_path: Path,
) -> None:
    import sqlite3
    from core.storage.stores.im_models import ensure_im_tables

    engine = SqliteEngine("main", tmp_path / "wm.db", migrations=MAIN_DB_MIGRATIONS)
    store = SqliteImStore(engine)
    store.migrate()
    try:
        store.create_thread(ImThread(id="im_w1", title="WM", chat_type="dm", characters=["七海"]))
        for idx in range(1, 5):
            role = "user" if idx % 2 == 1 else "assistant"
            store.append_message(
                "im_w1",
                ImMessage(id=f"w{idx}", thread_id="im_w1", role=role, speaker="七海", content=f"msg {idx}"),
            )

        assert store.advance_memory_extracted_seq("im_w1", 4) == 4
        assert store.advance_memory_extracted_seq("im_w1", 2) == 4
        assert store.get_thread("im_w1").last_memory_extracted_seq == 4

        # Removing trailing assistant turn rolls watermark back to last user turn (seq=3).
        deleted_turn, prev_user = store.delete_last_assistant_turn("im_w1")
        assert deleted_turn == 1
        assert prev_user is not None and prev_user.seq == 3
        assert store.get_thread("im_w1").last_memory_extracted_seq == 3

        # Truncating after seq=1 rolls watermark back to 1.
        assert store.delete_messages_after("im_w1", 1) == 2
        assert store.get_thread("im_w1").last_memory_extracted_seq == 1

        # Clearing messages resets watermark to 0.
        assert store.clear_messages("im_w1") == 1
        assert store.get_thread("im_w1").last_memory_extracted_seq == 0
    finally:
        engine.close()

    # Defensive ALTER TABLE adds missing columns on legacy dev tables and derives legacy segments cleanly.
    legacy_db = tmp_path / "legacy_im.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.row_factory = sqlite3.Row
    try:
        conn.execute(
            """
            CREATE TABLE im_threads (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                chat_type TEXT NOT NULL DEFAULT 'dm',
                characters_json TEXT NOT NULL DEFAULT '[]',
                player_character TEXT NOT NULL DEFAULT '',
                template_id TEXT NOT NULL DEFAULT '',
                template_name TEXT NOT NULL DEFAULT '',
                system_prompt TEXT NOT NULL DEFAULT '',
                topic TEXT NOT NULL DEFAULT '',
                voice_frequency TEXT NOT NULL DEFAULT 'occasional',
                proactive_enabled INTEGER NOT NULL DEFAULT 1,
                proactive_interval_sec INTEGER NOT NULL DEFAULT 180,
                proactive_allow_calls INTEGER NOT NULL DEFAULT 1,
                last_message_preview TEXT NOT NULL DEFAULT '',
                unread_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE im_messages (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                role TEXT NOT NULL,
                speaker TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                message_type TEXT NOT NULL DEFAULT 'text',
                voice_id TEXT NOT NULL DEFAULT '',
                voice_url TEXT NOT NULL DEFAULT '',
                voice_duration_ms INTEGER NOT NULL DEFAULT 0,
                voice_read INTEGER NOT NULL DEFAULT 0,
                attachments_json TEXT NOT NULL DEFAULT '[]',
                created_at REAL NOT NULL
            )
            """
        )
        conn.execute("INSERT INTO im_threads (id, created_at, updated_at) VALUES ('t_leg', '2026-01-01', 1.0)")
        conn.execute(
            """
            INSERT INTO im_messages (
                id, thread_id, seq, role, speaker, content, message_type,
                voice_id, voice_url, voice_duration_ms, voice_read, attachments_json, created_at
            ) VALUES ('m_leg', 't_leg', 1, 'assistant', '七海', '旧语音', 'voice', 'imv_leg1', '', 1500, 0, '[]', 2.0)
            """
        )
        ensure_im_tables(conn)
        thread_cols = {row[1] for row in conn.execute("PRAGMA table_info(im_threads)").fetchall()}
        msg_cols = {row[1] for row in conn.execute("PRAGMA table_info(im_messages)").fetchall()}
        assert "last_memory_extracted_seq" in thread_cols
        assert "memory_enabled" in thread_cols
        assert "segments_json" in msg_cols

        from core.storage.stores.im_models import message_from_row, thread_from_row

        thread_row = conn.execute("SELECT * FROM im_threads WHERE id = 't_leg'").fetchone()
        assert thread_from_row(thread_row).memory_enabled is True

        row = conn.execute("SELECT * FROM im_messages WHERE id = 'm_leg'").fetchone()
        decoded = message_from_row(row)
        assert decoded.segments == [
            {"type": "voice", "data": {"file_id": "imv_leg1", "read": False, "duration_ms": 1500, "text": "旧语音"}}
        ]
    finally:
        conn.close()
