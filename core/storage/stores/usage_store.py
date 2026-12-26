"""Per-request AI usage log in ``data/shinsekai.db``.

One row per billable request (LLM call or speech synthesis). The chat process
and the settings bridge are separate processes, so the log lives in the shared
SQLite file rather than in memory.
"""

from __future__ import annotations

import sqlite3
import time

from core.storage.sqlite_engine import SqliteEngine
from sdk.adapters.storage import BackendStatus
from sdk.adapters.usage import UsageEvent

USAGE_RETENTION_SECONDS = 400 * 24 * 3600

_COLUMNS = (
    "created_at", "kind", "provider", "model", "tier", "feature", "base_host",
    "input_tokens", "cached_input_tokens", "cache_write_tokens",
    "output_tokens", "reasoning_tokens", "characters",
    "reported_cost", "reported_currency", "images", "cast_key", "cast_label",
)


def ensure_usage_events_schema(connection: sqlite3.Connection) -> None:
    """Create or upgrade ``usage_events`` with cast attribution columns and indexes."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS usage_events (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at          REAL NOT NULL,
            kind                TEXT NOT NULL,
            provider            TEXT NOT NULL,
            model               TEXT NOT NULL,
            tier                TEXT NOT NULL DEFAULT '',
            feature             TEXT NOT NULL DEFAULT '',
            base_host           TEXT NOT NULL DEFAULT '',
            input_tokens        INTEGER NOT NULL DEFAULT 0,
            cached_input_tokens INTEGER NOT NULL DEFAULT 0,
            cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
            output_tokens       INTEGER NOT NULL DEFAULT 0,
            reasoning_tokens    INTEGER NOT NULL DEFAULT 0,
            characters          INTEGER NOT NULL DEFAULT 0,
            reported_cost       REAL,
            reported_currency   TEXT NOT NULL DEFAULT '',
            images              INTEGER NOT NULL DEFAULT 0,
            cast_key            TEXT NOT NULL DEFAULT '',
            cast_label          TEXT NOT NULL DEFAULT ''
        )
        """
    )
    columns = {row[1] for row in connection.execute("PRAGMA table_info(usage_events)")}
    if "images" not in columns:
        connection.execute("ALTER TABLE usage_events ADD COLUMN images INTEGER NOT NULL DEFAULT 0")
    for column in ("cast_key", "cast_label"):
        if column not in columns:
            connection.execute(f"ALTER TABLE usage_events ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_usage_cast_date ON usage_events(cast_key, created_at)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at)"
    )


class SqliteUsageStore:
    """Append usage events and read them back grouped."""

    def __init__(self, engine: SqliteEngine, *, clock=time.time, name: str = "usage.main") -> None:
        self._engine = engine
        self._clock = clock
        self._name = name

    @property
    def name(self) -> str:
        return self._name

    def migrate(self) -> None:
        with self._engine.write_connection() as connection:
            ensure_usage_events_schema(connection)

    def record(self, event: UsageEvent) -> None:
        with self._engine.write_connection() as connection:
            connection.execute(
                """
                INSERT INTO usage_events (
                    created_at, kind, provider, model, tier, feature, base_host,
                    input_tokens, cached_input_tokens, cache_write_tokens,
                    output_tokens, reasoning_tokens, characters,
                    reported_cost, reported_currency, images, cast_key, cast_label
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    float(event.created_at),
                    event.kind,
                    event.provider,
                    event.model,
                    event.tier,
                    event.feature,
                    event.base_host,
                    max(0, int(event.input_tokens)),
                    max(0, int(event.cached_input_tokens)),
                    max(0, int(event.cache_write_tokens)),
                    max(0, int(event.output_tokens)),
                    max(0, int(event.reasoning_tokens)),
                    max(0, int(event.characters)),
                    None if event.reported_cost is None else float(event.reported_cost),
                    event.reported_currency,
                    max(0, int(event.images)),
                    event.cast_key,
                    event.cast_label,
                ),
            )

    def ledger_revision(self) -> tuple[int, int]:
        """Detect appends, pruning and clears, including writes by another process."""
        with self._engine.read_connection() as db:
            row = db.execute(
                "SELECT (SELECT COALESCE(MAX(id), 0) FROM usage_events), (SELECT COUNT(*) FROM usage_events)"
            ).fetchone()
        return int(row[0]), int(row[1])

    def casts(self) -> list[dict[str, str]]:
        """One label per cast, using its latest recorded name."""
        with self._engine.read_connection() as connection:
            rows = connection.execute(
                """
                SELECT cast_key, cast_label FROM usage_events
                WHERE id IN (SELECT MAX(id) FROM usage_events WHERE cast_key <> '' GROUP BY cast_key)
                ORDER BY id DESC
                """
            ).fetchall()
        return [{"key": row[0], "label": row[1]} for row in rows]

    def events(
        self, *, since: float = 0.0, until: float | None = None, cast_key: str | None = None,
    ) -> list[UsageEvent]:
        """Every event in ``[since, until)``, oldest first."""
        by_cast = "AND cast_key = ?" if cast_key is not None else ""
        query = f"""
            SELECT {", ".join(_COLUMNS)} FROM usage_events
            WHERE created_at >= ? AND created_at < ? {by_cast}
            ORDER BY created_at
        """  # noqa: S608 - column names are module constants
        end = float(until) if until is not None else float("inf")
        params = (float(since), end) if cast_key is None else (float(since), end, cast_key)
        with self._engine.read_connection() as connection:
            rows = connection.execute(query, params).fetchall()
        return [
            UsageEvent(
                created_at=float(row[0]),
                kind=str(row[1] or ""),
                provider=str(row[2] or ""),
                model=str(row[3] or ""),
                tier=str(row[4] or ""),
                feature=str(row[5] or ""),
                base_host=str(row[6] or ""),
                input_tokens=int(row[7] or 0),
                cached_input_tokens=int(row[8] or 0),
                cache_write_tokens=int(row[9] or 0),
                output_tokens=int(row[10] or 0),
                reasoning_tokens=int(row[11] or 0),
                characters=int(row[12] or 0),
                reported_cost=None if row[13] is None else float(row[13]),
                reported_currency=str(row[14] or ""),
                images=int(row[15] or 0),
                cast_key=str(row[16] or ""),
                cast_label=str(row[17] or ""),
            )
            for row in rows
        ]

    def prune(self, *, older_than: float | None = None) -> int:
        """Drop events older than the retention window; returns how many went."""
        cutoff = older_than if older_than is not None else self._clock() - USAGE_RETENTION_SECONDS
        with self._engine.write_connection() as connection:
            cursor = connection.execute("DELETE FROM usage_events WHERE created_at < ?", (float(cutoff),))
            return int(cursor.rowcount or 0)

    def clear(self) -> int:
        with self._engine.write_connection() as connection:
            cursor = connection.execute("DELETE FROM usage_events")
            return int(cursor.rowcount or 0)

    def status(self) -> BackendStatus:
        engine_status = self._engine.status()
        detail = engine_status.detail
        healthy = engine_status.healthy
        if healthy:
            try:
                with self._engine.read_connection() as connection:
                    count = int(connection.execute("SELECT COUNT(*) FROM usage_events").fetchone()[0])
                detail = f"table=usage_events rows={count}"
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


__all__ = ["USAGE_RETENTION_SECONDS", "SqliteUsageStore", "ensure_usage_events_schema"]
