"""Pydantic records, normalizers, and SQLite row mappers for isolated IM tables."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
import json
import sqlite3
import time
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from core.storage.stores.im_segments import (
    derive_alt_message,
    derive_segments_from_legacy,
    normalize_onebot_segments,
    sync_legacy_fields_from_segments,
)

IM_CHAT_TYPES: tuple[str, ...] = ("dm", "group")
IM_VOICE_FREQUENCIES: tuple[str, ...] = ("off", "rare", "occasional", "frequent")
IM_MESSAGE_TYPES: tuple[str, ...] = ("text", "voice", "call_record")

DEFAULT_IM_PROACTIVE_INTERVAL_SEC = 180
MIN_IM_PROACTIVE_INTERVAL_SEC = 30
MAX_IM_PROACTIVE_INTERVAL_SEC = 86400


def normalize_im_chat_type(value: Any, characters: Sequence[str] = ()) -> str:
    """Normalize chat type to ``'dm'`` or ``'group'``."""
    clean = str(value or "").strip().lower()
    if clean in IM_CHAT_TYPES:
        return clean
    active = [str(name).strip() for name in characters if str(name or "").strip()]
    return "group" if len(active) > 1 else "dm"


def normalize_im_voice_frequency(value: Any, *, default: str = "occasional") -> str:
    """Normalize IM voice note frequency."""
    clean = str(value or "").strip().lower()
    return clean if clean in IM_VOICE_FREQUENCIES else default


def clamp_im_proactive_interval(
    value: Any, *, default: int = DEFAULT_IM_PROACTIVE_INTERVAL_SEC
) -> int:
    """Clamp proactive check-in interval to ``[30, 3600]`` seconds."""
    try:
        parsed = int(float(value))
    except (TypeError, ValueError):
        return default
    return max(MIN_IM_PROACTIVE_INTERVAL_SEC, min(MAX_IM_PROACTIVE_INTERVAL_SEC, parsed))


def format_im_message_preview(
    message_type: str,
    content: str,
    duration_ms: int = 0,
    *,
    alt_message: str = "",
) -> str:
    """Derive a concise sidebar preview line for an IM message."""
    kind = str(message_type or "text").strip().lower()
    raw = str(content or "").strip() or str(alt_message or "").strip()
    clean = " ".join(raw.split())
    if kind == "voice":
        secs = max(1, round(int(duration_ms or 0) / 1000))
        return f'[语音 {secs}"] {clean}'.strip()[:140]
    if kind == "call_record":
        return clean[:140]
    return clean[:140]


class ImThread(BaseModel):
    """Persistent thread record in the isolated ``im_threads`` table."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(..., min_length=1)
    title: str = Field(default="")
    chat_type: str = Field(default="dm")
    characters: list[str] = Field(default_factory=list)
    player_character: str = Field(default="")
    template_id: str = Field(default="")
    template_name: str = Field(default="")
    system_prompt: str = Field(default="")
    topic: str = Field(default="")
    voice_frequency: str = Field(default="occasional")
    proactive_enabled: bool = Field(default=True)
    proactive_interval_sec: int = Field(default=DEFAULT_IM_PROACTIVE_INTERVAL_SEC)
    proactive_allow_calls: bool = Field(default=True)
    memory_enabled: bool = Field(default=True)
    last_message_preview: str = Field(default="")
    unread_count: int = Field(default=0)
    last_memory_extracted_seq: int = Field(default=0, ge=0)
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat(),
    )
    updated_at: float = Field(default_factory=time.time)


class ImMessage(BaseModel):
    """Persistent message row in the isolated ``im_messages`` table."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(..., min_length=1)
    thread_id: str = Field(..., min_length=1)
    seq: int = Field(default=0)
    role: str = Field(default="assistant")
    speaker: str = Field(default="")
    content: str = Field(default="")
    message_type: str = Field(default="text")
    voice_id: str = Field(default="")
    voice_url: str = Field(default="")
    voice_duration_ms: int = Field(default=0)
    voice_read: bool = Field(default=False)
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    segments: list[dict[str, Any]] = Field(default_factory=list)
    created_at: float = Field(default_factory=time.time)


class ImCompactCheckpoint(BaseModel):
    """Persisted rolling-compaction anchor in ``im_compact_checkpoints``."""

    model_config = ConfigDict(frozen=True)

    id: int = Field(default=0)
    thread_id: str = Field(..., min_length=1)
    up_to_seq: int = Field(..., ge=1)
    rolling_summary: str = Field(..., min_length=1)
    created_at: float = Field(default_factory=time.time)


def normalize_im_thread(thread: ImThread) -> ImThread:
    """Normalize cast list, mode, voice settings, and updated timestamp on write."""
    chars = [str(item).strip() for item in thread.characters if str(item or "").strip()]
    return thread.model_copy(
        update={
            "characters": chars,
            "chat_type": normalize_im_chat_type(thread.chat_type, chars),
            "voice_frequency": normalize_im_voice_frequency(thread.voice_frequency),
            "proactive_interval_sec": clamp_im_proactive_interval(thread.proactive_interval_sec),
            "updated_at": float(thread.updated_at or time.time()),
        }
    )


def thread_from_row(row: sqlite3.Row | Mapping[str, Any]) -> ImThread:
    """Decode one ``im_threads`` SQLite row into ``ImThread``."""
    try:
        chars = json.loads(row["characters_json"] or "[]")
    except (TypeError, ValueError):
        chars = []
    return ImThread(
        id=str(row["id"]),
        title=str(row["title"] or ""),
        chat_type=str(row["chat_type"] or "dm"),
        characters=[str(c) for c in chars if str(c or "").strip()] if isinstance(chars, list) else [],
        player_character=str(row["player_character"] or ""),
        template_id=str(row["template_id"] or ""),
        template_name=str(row["template_name"] or ""),
        system_prompt=str(row["system_prompt"] or ""),
        topic=str(row["topic"] or ""),
        voice_frequency=str(row["voice_frequency"] or "occasional"),
        proactive_enabled=bool(row["proactive_enabled"]),
        proactive_interval_sec=int(row["proactive_interval_sec"] or DEFAULT_IM_PROACTIVE_INTERVAL_SEC),
        proactive_allow_calls=bool(row["proactive_allow_calls"]),
        memory_enabled=bool(row["memory_enabled"]) if "memory_enabled" in row.keys() else True,
        last_message_preview=str(row["last_message_preview"] or ""),
        unread_count=int(row["unread_count"] or 0),
        last_memory_extracted_seq=max(
            0,
            int(row["last_memory_extracted_seq"] or 0)
            if "last_memory_extracted_seq" in row.keys()
            else 0,
        ),
        created_at=str(row["created_at"] or ""),
        updated_at=float(row["updated_at"] or 0.0),
    )


def thread_to_row_params(item: ImThread) -> tuple[Any, ...]:
    """Encode an ``ImThread`` into the 19-column SQL parameter tuple for upsert queries."""
    return (
        item.id,
        item.title,
        item.chat_type,
        json.dumps(item.characters, ensure_ascii=False),
        item.player_character,
        item.template_id,
        item.template_name,
        item.system_prompt,
        item.topic,
        item.voice_frequency,
        1 if item.proactive_enabled else 0,
        int(item.proactive_interval_sec),
        1 if item.proactive_allow_calls else 0,
        1 if item.memory_enabled else 0,
        item.last_message_preview,
        max(0, int(item.unread_count or 0)),
        max(0, int(item.last_memory_extracted_seq or 0)),
        item.created_at,
        float(item.updated_at),
    )


def normalize_im_message(message: ImMessage) -> ImMessage:
    """Ensure OneBot 12 segments and legacy scalar columns remain consistent on write."""
    normalized_segs = normalize_onebot_segments(message.segments)
    if normalized_segs:
        synced = sync_legacy_fields_from_segments(
            normalized_segs,
            fallback_content=message.content,
        )
        return message.model_copy(
            update={
                "segments": normalized_segs,
                "content": synced["content"],
                "message_type": synced["message_type"],
                "voice_id": synced["voice_id"],
                "voice_url": synced["voice_url"],
                "voice_duration_ms": synced["voice_duration_ms"],
                "voice_read": synced["voice_read"],
                "attachments": synced["attachments"],
            }
        )
    derived = derive_segments_from_legacy(
        content=message.content,
        message_type=message.message_type,
        voice_id=message.voice_id,
        voice_url=message.voice_url,
        voice_duration_ms=message.voice_duration_ms,
        voice_read=message.voice_read,
        attachments=message.attachments,
        speaker=message.speaker,
    )
    return message.model_copy(update={"segments": derived})


def message_from_row(row: sqlite3.Row | Mapping[str, Any]) -> ImMessage:
    """Decode one ``im_messages`` SQLite row into ``ImMessage`` with OneBot 12 fallback."""
    keys = set(row.keys())
    try:
        attachments = json.loads(row["attachments_json"] or "[]")
    except (TypeError, ValueError):
        attachments = []
    clean_attachments = attachments if isinstance(attachments, list) else []

    raw_segments: Any = []
    if "segments_json" in keys:
        try:
            raw_segments = json.loads(row["segments_json"] or "[]")
        except (TypeError, ValueError):
            raw_segments = []
    segments = normalize_onebot_segments(raw_segments)

    content = str(row["content"] or "")
    message_type = str(row["message_type"] or "text")
    voice_id = str(row["voice_id"] or "")
    voice_url = str(row["voice_url"] or "")
    voice_duration_ms = int(row["voice_duration_ms"] or 0)
    voice_read = bool(row["voice_read"])
    speaker = str(row["speaker"] or "")

    if not segments:
        segments = derive_segments_from_legacy(
            content=content,
            message_type=message_type,
            voice_id=voice_id,
            voice_url=voice_url,
            voice_duration_ms=voice_duration_ms,
            voice_read=voice_read,
            attachments=clean_attachments,
            speaker=speaker,
        )

    return ImMessage(
        id=str(row["id"]),
        thread_id=str(row["thread_id"]),
        seq=int(row["seq"] or 0),
        role=str(row["role"] or "assistant"),
        speaker=speaker,
        content=content,
        message_type=message_type,
        voice_id=voice_id,
        voice_url=voice_url,
        voice_duration_ms=voice_duration_ms,
        voice_read=voice_read,
        attachments=clean_attachments,
        segments=segments,
        created_at=float(row["created_at"] or 0.0),
    )


def message_to_row_params(item: ImMessage) -> tuple[Any, ...]:
    """Encode an ``ImMessage`` into the 14-column SQL parameter tuple."""
    return (
        item.id,
        item.thread_id,
        int(item.seq),
        item.role,
        item.speaker,
        item.content,
        item.message_type,
        item.voice_id,
        item.voice_url,
        int(item.voice_duration_ms or 0),
        1 if item.voice_read else 0,
        json.dumps(item.attachments, ensure_ascii=False),
        json.dumps(item.segments, ensure_ascii=False),
        float(item.created_at),
    )


def checkpoint_from_row(row: sqlite3.Row | Mapping[str, Any]) -> ImCompactCheckpoint:
    """Decode one ``im_compact_checkpoints`` SQLite row into ``ImCompactCheckpoint``."""
    return ImCompactCheckpoint(
        id=int(row["id"] or 0),
        thread_id=str(row["thread_id"]),
        up_to_seq=int(row["up_to_seq"]),
        rolling_summary=str(row["rolling_summary"]),
        created_at=float(row["created_at"] or 0.0),
    )


UPSERT_IM_THREAD_SQL = """
INSERT INTO im_threads (
    id, title, chat_type, characters_json, player_character, template_id, template_name,
    system_prompt, topic, voice_frequency, proactive_enabled, proactive_interval_sec,
    proactive_allow_calls, memory_enabled, last_message_preview, unread_count,
    last_memory_extracted_seq, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
    title = excluded.title,
    chat_type = excluded.chat_type,
    characters_json = excluded.characters_json,
    player_character = excluded.player_character,
    template_id = excluded.template_id,
    template_name = excluded.template_name,
    system_prompt = excluded.system_prompt,
    topic = excluded.topic,
    voice_frequency = excluded.voice_frequency,
    proactive_enabled = excluded.proactive_enabled,
    proactive_interval_sec = excluded.proactive_interval_sec,
    proactive_allow_calls = excluded.proactive_allow_calls,
    memory_enabled = excluded.memory_enabled,
    last_message_preview = excluded.last_message_preview,
    unread_count = excluded.unread_count,
    last_memory_extracted_seq = excluded.last_memory_extracted_seq,
    updated_at = excluded.updated_at
"""

INSERT_IM_MESSAGE_SQL = """
INSERT INTO im_messages (
    id, thread_id, seq, role, speaker, content, message_type,
    voice_id, voice_url, voice_duration_ms, voice_read, attachments_json, segments_json, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
"""


def ensure_im_tables(connection: sqlite3.Connection) -> None:
    """Create isolated IM threads, messages, and compact checkpoints tables idempotently."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS _catalog_meta (
            table_name TEXT PRIMARY KEY,
            revision   TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS im_threads (
            id                        TEXT PRIMARY KEY,
            title                     TEXT NOT NULL DEFAULT '',
            chat_type                 TEXT NOT NULL DEFAULT 'dm',
            characters_json           TEXT NOT NULL DEFAULT '[]',
            player_character          TEXT NOT NULL DEFAULT '',
            template_id               TEXT NOT NULL DEFAULT '',
            template_name             TEXT NOT NULL DEFAULT '',
            system_prompt             TEXT NOT NULL DEFAULT '',
            topic                     TEXT NOT NULL DEFAULT '',
            voice_frequency           TEXT NOT NULL DEFAULT 'occasional',
            proactive_enabled         INTEGER NOT NULL DEFAULT 1,
            proactive_interval_sec    INTEGER NOT NULL DEFAULT 180,
            proactive_allow_calls     INTEGER NOT NULL DEFAULT 1,
            memory_enabled            INTEGER NOT NULL DEFAULT 1,
            last_message_preview      TEXT NOT NULL DEFAULT '',
            unread_count              INTEGER NOT NULL DEFAULT 0,
            last_memory_extracted_seq INTEGER NOT NULL DEFAULT 0,
            created_at                TEXT NOT NULL,
            updated_at                REAL NOT NULL
        )
        """
    )
    cols = {row[1] for row in connection.execute("PRAGMA table_info(im_threads)").fetchall()}
    if "last_memory_extracted_seq" not in cols:
        connection.execute(
            "ALTER TABLE im_threads ADD COLUMN last_memory_extracted_seq INTEGER NOT NULL DEFAULT 0"
        )
    if "memory_enabled" not in cols:
        connection.execute(
            "ALTER TABLE im_threads ADD COLUMN memory_enabled INTEGER NOT NULL DEFAULT 1"
        )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS im_messages (
            id                TEXT PRIMARY KEY,
            thread_id         TEXT NOT NULL REFERENCES im_threads(id) ON DELETE CASCADE,
            seq               INTEGER NOT NULL,
            role              TEXT NOT NULL,
            speaker           TEXT NOT NULL DEFAULT '',
            content           TEXT NOT NULL DEFAULT '',
            message_type      TEXT NOT NULL DEFAULT 'text',
            voice_id          TEXT NOT NULL DEFAULT '',
            voice_url         TEXT NOT NULL DEFAULT '',
            voice_duration_ms INTEGER NOT NULL DEFAULT 0,
            voice_read        INTEGER NOT NULL DEFAULT 0,
            attachments_json  TEXT NOT NULL DEFAULT '[]',
            segments_json     TEXT NOT NULL DEFAULT '[]',
            created_at        REAL NOT NULL,
            UNIQUE(thread_id, seq)
        )
        """
    )
    msg_cols = {row[1] for row in connection.execute("PRAGMA table_info(im_messages)").fetchall()}
    if "segments_json" not in msg_cols:
        connection.execute(
            "ALTER TABLE im_messages ADD COLUMN segments_json TEXT NOT NULL DEFAULT '[]'"
        )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS im_compact_checkpoints (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            thread_id       TEXT NOT NULL REFERENCES im_threads(id) ON DELETE CASCADE,
            up_to_seq       INTEGER NOT NULL,
            rolling_summary TEXT NOT NULL,
            created_at      REAL NOT NULL
        )
        """
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_im_threads_updated ON im_threads(updated_at DESC, id ASC)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_im_messages_thread_seq ON im_messages(thread_id, seq)"
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_im_compact_checkpoints_thread_seq
            ON im_compact_checkpoints(thread_id, up_to_seq DESC, id DESC)
        """
    )
    connection.execute(
        "INSERT OR IGNORE INTO _catalog_meta(table_name, revision) VALUES ('im_threads', ?)",
        (uuid4().hex,),
    )


__all__ = [
    "DEFAULT_IM_PROACTIVE_INTERVAL_SEC",
    "IM_CHAT_TYPES",
    "IM_MESSAGE_TYPES",
    "IM_VOICE_FREQUENCIES",
    "INSERT_IM_MESSAGE_SQL",
    "ImCompactCheckpoint",
    "ImMessage",
    "ImThread",
    "UPSERT_IM_THREAD_SQL",
    "checkpoint_from_row",
    "clamp_im_proactive_interval",
    "ensure_im_tables",
    "format_im_message_preview",
    "message_from_row",
    "message_to_row_params",
    "normalize_im_chat_type",
    "normalize_im_message",
    "normalize_im_thread",
    "normalize_im_voice_frequency",
    "thread_from_row",
    "thread_to_row_params",
]
