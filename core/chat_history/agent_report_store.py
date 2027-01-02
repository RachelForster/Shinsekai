"""Agent task reports the role chat received, and each attempt to tell the user, in ``history.db``.

A report is one delivery from the Agent host (a task result, a question or an approval reminder),
kept by its ``deliveryId``: receiving it again, also after a restart, finds the stored row and adds
nothing. A report stays ``open`` until it was heard (``heard``) or will never be told
(``dropped``: its context was reverted, its question went stale, or telling it failed for good);
``acked`` records that the host was told so.

Each try to tell it is an attempt with its own ID (``<deliveryId>#<n>``), which the chat turn
carries as its dedupe key. An attempt moves ``pending`` -> ``handed`` (a turn took it) ->
``started`` (its first line was about to be shown) and ends ``completed``, ``interrupted``,
``failed`` or ``void``. Every move is a conditional update on the expected states, so two
threads, or a stale event after a restart, cannot move one attempt twice. A report has at most
one live (pending, handed or started) attempt.

Context voids (revert, clear) are kept per branch as the task IDs known at that moment; a later
delivery from one of them is dropped even if the host was never told.

The tables are created on first use (``CREATE TABLE IF NOT EXISTS``); older session databases
need no migration and nothing here touches the main database.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
import sqlite3
import threading
from typing import Any

from core.chat_history.sqlite_pool import SqliteConnectionPool

REPORT_OPEN = "open"
REPORT_HEARD = "heard"
REPORT_DROPPED = "dropped"

ATTEMPT_PENDING = "pending"
ATTEMPT_HANDED = "handed"
ATTEMPT_STARTED = "started"
ATTEMPT_COMPLETED = "completed"
ATTEMPT_INTERRUPTED = "interrupted"
ATTEMPT_FAILED = "failed"
ATTEMPT_VOID = "void"
LIVE_ATTEMPT_STATES = (ATTEMPT_PENDING, ATTEMPT_HANDED, ATTEMPT_STARTED)

_DDL = """
CREATE TABLE IF NOT EXISTS agent_reports (
    delivery_id      TEXT PRIMARY KEY,
    task_id          TEXT NOT NULL,
    root_task_id     TEXT NOT NULL DEFAULT '',
    kind             TEXT NOT NULL,
    branch_id        TEXT NOT NULL,
    context_epoch    INTEGER NOT NULL DEFAULT 0,
    input_request_id TEXT NOT NULL DEFAULT '',
    delivery_json    TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'open',
    reason           TEXT NOT NULL DEFAULT '',
    acked            INTEGER NOT NULL DEFAULT 0,
    received_at_ms   INTEGER NOT NULL DEFAULT 0,
    closed_at_ms     INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS agent_report_attempts (
    attempt_id      TEXT PRIMARY KEY,
    delivery_id     TEXT NOT NULL,
    ordinal         INTEGER NOT NULL,
    mode            TEXT NOT NULL,
    state           TEXT NOT NULL DEFAULT 'pending',
    reason          TEXT NOT NULL DEFAULT '',
    history_turn_id TEXT NOT NULL DEFAULT '',
    created_at_ms   INTEGER NOT NULL DEFAULT 0,
    updated_at_ms   INTEGER NOT NULL DEFAULT 0,
    UNIQUE (delivery_id, ordinal)
);
CREATE TABLE IF NOT EXISTS agent_report_voids (
    branch_id    TEXT NOT NULL,
    task_id      TEXT NOT NULL,
    voided_at_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (branch_id, task_id)
);
"""


@dataclass(frozen=True, slots=True)
class NewReport:
    """A delivery as received, before it is stored."""

    delivery_id: str
    task_id: str
    kind: str
    branch_id: str
    delivery_json: str
    root_task_id: str = ""
    context_epoch: int = 0
    input_request_id: str = ""


@dataclass(frozen=True, slots=True)
class StoredReport:
    delivery_id: str
    task_id: str
    root_task_id: str
    kind: str
    branch_id: str
    context_epoch: int
    input_request_id: str
    delivery_json: str
    status: str
    reason: str
    acked: bool
    received_at_ms: int


@dataclass(frozen=True, slots=True)
class ReportAttempt:
    attempt_id: str
    delivery_id: str
    ordinal: int
    mode: str
    state: str
    reason: str
    history_turn_id: str
    updated_at_ms: int

    @property
    def live(self) -> bool:
        return self.state in LIVE_ATTEMPT_STATES


def _report(row: sqlite3.Row) -> StoredReport:
    return StoredReport(
        delivery_id=row["delivery_id"], task_id=row["task_id"], root_task_id=row["root_task_id"],
        kind=row["kind"], branch_id=row["branch_id"], context_epoch=int(row["context_epoch"]),
        input_request_id=row["input_request_id"], delivery_json=row["delivery_json"],
        status=row["status"], reason=row["reason"], acked=bool(row["acked"]),
        received_at_ms=int(row["received_at_ms"]),
    )


def _attempt(row: sqlite3.Row) -> ReportAttempt:
    return ReportAttempt(
        attempt_id=row["attempt_id"], delivery_id=row["delivery_id"], ordinal=int(row["ordinal"]),
        mode=row["mode"], state=row["state"], reason=row["reason"],
        history_turn_id=row["history_turn_id"], updated_at_ms=int(row["updated_at_ms"]),
    )


def _marks(values: Iterable[str]) -> tuple[str, tuple[str, ...]]:
    items = tuple(values)
    return ",".join("?" for _ in items), items


class AgentReportStore:
    """Reports and attempts over one SQLite database (normally the session's ``history.db``)."""

    def __init__(self, pool: SqliteConnectionPool, write_lock: Any | None = None) -> None:
        self._pool = pool
        self._write_lock = write_lock if write_lock is not None else threading.RLock()
        with self._write_lock, self._pool._borrow_conn() as conn:
            conn.executescript(_DDL)
            conn.commit()

    @classmethod
    def for_session(cls, session_store: object) -> AgentReportStore:
        """Share ``session_store``'s database; a store without one gets a private in-memory DB."""
        pool = getattr(session_store, "_pool", None)
        lock = getattr(session_store, "_write_lock", None)
        if isinstance(pool, SqliteConnectionPool) and lock is not None:
            return cls(pool, lock)
        return cls(SqliteConnectionPool(":memory:", name="db.pool.agent_reports"))

    # -- reports ----------------------------------------------------------------------------
    def receive(self, report: NewReport, *, now_ms: int) -> tuple[StoredReport, bool]:
        """Store ``report`` unless known; returns the stored row and whether it is new."""
        with self._write_lock, self._pool._borrow_conn() as conn:
            created = conn.execute(
                "INSERT OR IGNORE INTO agent_reports (delivery_id, task_id, root_task_id, kind, branch_id,"
                " context_epoch, input_request_id, delivery_json, received_at_ms)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (report.delivery_id, report.task_id, report.root_task_id, report.kind, report.branch_id,
                 int(report.context_epoch), report.input_request_id, report.delivery_json, int(now_ms)),
            ).rowcount == 1
            conn.commit()
            row = conn.execute("SELECT * FROM agent_reports WHERE delivery_id = ?", (report.delivery_id,)).fetchone()
        return _report(row), created

    def report(self, delivery_id: str) -> StoredReport | None:
        with self._pool._borrow_conn() as conn:
            row = conn.execute("SELECT * FROM agent_reports WHERE delivery_id = ?", (delivery_id,)).fetchone()
        return _report(row) if row is not None else None

    def reports(self, *, status: str | None = None, branch_id: str | None = None) -> list[StoredReport]:
        """Reports in the order they arrived, optionally only one status or branch."""
        clauses, params = [], []
        if status is not None:
            clauses.append("status = ?")
            params.append(status)
        if branch_id is not None:
            clauses.append("branch_id = ?")
            params.append(branch_id)
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
        with self._pool._borrow_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_reports" + where + " ORDER BY received_at_ms ASC, rowid ASC", params
            ).fetchall()
        return [_report(row) for row in rows]

    def unacked(self) -> list[StoredReport]:
        """Closed reports the host has not yet been told about."""
        with self._pool._borrow_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_reports WHERE status != ? AND acked = 0 ORDER BY received_at_ms, rowid",
                (REPORT_OPEN,),
            ).fetchall()
        return [_report(row) for row in rows]

    def close_report(self, delivery_id: str, status: str, *, reason: str = "", now_ms: int) -> bool:
        """Close an open report as ``heard`` or ``dropped``; its live attempt becomes void."""
        if status not in (REPORT_HEARD, REPORT_DROPPED):
            raise ValueError(f"not a closing status: {status!r}")
        with self._write_lock, self._pool._borrow_conn() as conn:
            closed = conn.execute(
                "UPDATE agent_reports SET status = ?, reason = ?, closed_at_ms = ?"
                " WHERE delivery_id = ? AND status = ?",
                (status, reason, int(now_ms), delivery_id, REPORT_OPEN),
            ).rowcount == 1
            if closed:
                self._void_live(conn, (delivery_id,), reason or status, now_ms)
            conn.commit()
        return closed

    def mark_acked(self, delivery_id: str) -> bool:
        with self._write_lock, self._pool._borrow_conn() as conn:
            done = conn.execute(
                "UPDATE agent_reports SET acked = 1 WHERE delivery_id = ? AND status != ? AND acked = 0",
                (delivery_id, REPORT_OPEN),
            ).rowcount == 1
            conn.commit()
        return done

    # -- attempts ---------------------------------------------------------------------------
    def add_attempt(
        self, delivery_id: str, mode: str, *, now_ms: int, closed: bool = False
    ) -> ReportAttempt | None:
        """A new pending attempt; None when the report is not open or already has a live one.

        ``closed``: the report may also be closed (the user asked to hear it again).
        """
        with self._write_lock, self._pool._borrow_conn() as conn:
            report = conn.execute(
                "SELECT status FROM agent_reports WHERE delivery_id = ?", (delivery_id,)
            ).fetchone()
            marks, live = _marks(LIVE_ATTEMPT_STATES)
            busy = conn.execute(
                f"SELECT 1 FROM agent_report_attempts WHERE delivery_id = ? AND state IN ({marks})",
                (delivery_id, *live),
            ).fetchone()
            if report is None or (report["status"] != REPORT_OPEN and not closed) or busy is not None:
                return None
            ordinal = int(conn.execute(
                "SELECT COALESCE(MAX(ordinal), 0) FROM agent_report_attempts WHERE delivery_id = ?",
                (delivery_id,),
            ).fetchone()[0]) + 1
            attempt_id = f"{delivery_id}#{ordinal}"
            conn.execute(
                "INSERT INTO agent_report_attempts (attempt_id, delivery_id, ordinal, mode, created_at_ms,"
                " updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
                (attempt_id, delivery_id, ordinal, mode, int(now_ms), int(now_ms)),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM agent_report_attempts WHERE attempt_id = ?", (attempt_id,)).fetchone()
        return _attempt(row)

    def attempt(self, attempt_id: str) -> ReportAttempt | None:
        with self._pool._borrow_conn() as conn:
            row = conn.execute("SELECT * FROM agent_report_attempts WHERE attempt_id = ?", (attempt_id,)).fetchone()
        return _attempt(row) if row is not None else None

    def attempts(self, delivery_id: str) -> list[ReportAttempt]:
        with self._pool._borrow_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM agent_report_attempts WHERE delivery_id = ? ORDER BY ordinal", (delivery_id,)
            ).fetchall()
        return [_attempt(row) for row in rows]

    def attempts_in(self, states: Iterable[str]) -> list[ReportAttempt]:
        marks, values = _marks(states)
        with self._pool._borrow_conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM agent_report_attempts WHERE state IN ({marks}) ORDER BY created_at_ms, rowid",
                values,
            ).fetchall()
        return [_attempt(row) for row in rows]

    def move_attempt(
        self,
        attempt_id: str,
        to_state: str,
        *,
        from_states: Iterable[str],
        now_ms: int,
        reason: str = "",
        history_turn_id: str | None = None,
    ) -> bool:
        """Move one attempt only if it is still in one of ``from_states``; True when it moved."""
        marks, expected = _marks(from_states)
        assignments, params = ["state = ?", "reason = ?", "updated_at_ms = ?"], [to_state, reason, int(now_ms)]
        if history_turn_id is not None:
            assignments.append("history_turn_id = ?")
            params.append(history_turn_id)
        with self._write_lock, self._pool._borrow_conn() as conn:
            moved = conn.execute(
                f"UPDATE agent_report_attempts SET {', '.join(assignments)}"
                f" WHERE attempt_id = ? AND state IN ({marks})",
                (*params, attempt_id, *expected),
            ).rowcount == 1
            conn.commit()
        return moved

    @staticmethod
    def _void_live(conn: sqlite3.Connection, delivery_ids: tuple[str, ...], reason: str, now_ms: int) -> None:
        if not delivery_ids:
            return
        ids, id_values = _marks(delivery_ids)
        live, live_values = _marks(LIVE_ATTEMPT_STATES)
        conn.execute(
            f"UPDATE agent_report_attempts SET state = ?, reason = ?, updated_at_ms = ?"
            f" WHERE delivery_id IN ({ids}) AND state IN ({live})",
            (ATTEMPT_VOID, reason, int(now_ms), *id_values, *live_values),
        )

    # -- context voids ----------------------------------------------------------------------
    def void_branch(
        self, branch_id: str, *, task_ids: Iterable[str], reason: str, now_ms: int
    ) -> tuple[str, ...]:
        """Drop the branch's open reports, end every live attempt on it (also the replay of a
        closed one) and remember ``task_ids`` as void on it."""
        with self._write_lock, self._pool._borrow_conn() as conn:
            dropped = tuple(
                row["delivery_id"] for row in conn.execute(
                    "SELECT delivery_id FROM agent_reports WHERE branch_id = ? AND status = ?",
                    (branch_id, REPORT_OPEN),
                ).fetchall()
            )
            marks, values = _marks(dropped)
            if dropped:
                conn.execute(
                    f"UPDATE agent_reports SET status = ?, reason = ?, closed_at_ms = ?"
                    f" WHERE delivery_id IN ({marks}) AND status = ?",
                    (REPORT_DROPPED, reason, int(now_ms), *values, REPORT_OPEN),
                )
            live, live_values = _marks(LIVE_ATTEMPT_STATES)
            conn.execute(
                f"UPDATE agent_report_attempts SET state = ?, reason = ?, updated_at_ms = ?"
                f" WHERE state IN ({live})"
                f" AND delivery_id IN (SELECT delivery_id FROM agent_reports WHERE branch_id = ?)",
                (ATTEMPT_VOID, reason, int(now_ms), *live_values, branch_id),
            )
            conn.executemany(
                "INSERT OR IGNORE INTO agent_report_voids (branch_id, task_id, voided_at_ms) VALUES (?, ?, ?)",
                [(branch_id, task, int(now_ms)) for task in sorted({str(t) for t in task_ids if t})],
            )
            conn.commit()
        return dropped

    def voided_tasks(self, branch_id: str) -> frozenset[str]:
        """Tasks whose context was reverted or cleared on ``branch_id``."""
        with self._pool._borrow_conn() as conn:
            rows = conn.execute("SELECT task_id FROM agent_report_voids WHERE branch_id = ?", (branch_id,)).fetchall()
        return frozenset(str(row["task_id"]) for row in rows)


__all__ = [
    "ATTEMPT_COMPLETED",
    "ATTEMPT_FAILED",
    "ATTEMPT_HANDED",
    "ATTEMPT_INTERRUPTED",
    "ATTEMPT_PENDING",
    "ATTEMPT_STARTED",
    "ATTEMPT_VOID",
    "AgentReportStore",
    "LIVE_ATTEMPT_STATES",
    "NewReport",
    "REPORT_DROPPED",
    "REPORT_HEARD",
    "REPORT_OPEN",
    "ReportAttempt",
    "StoredReport",
]
