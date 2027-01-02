"""Pure sqlite3 connection pool shared by the session and memory stores.

Extracted verbatim from ``core.vector_store.sqlite_hybrid_store`` so that the
session store can own a pooled, WAL-enabled SQLite connection without importing
NumPy. ``SqliteHybridStore`` composes this pool for its vector/FTS features.
"""

from __future__ import annotations

import contextlib
import sqlite3
import threading
import uuid
from pathlib import Path
from typing import Iterator


class SqliteConnectionPool:
    """Reentrant, thread-safe sqlite3 connection pool over one database target."""

    def __init__(
        self,
        db_path: str | Path = ":memory:",
        *,
        max_idle_connections: int = 4,
        name: str | None = None,
    ) -> None:
        self._is_memory = str(db_path) == ":memory:"
        if self._is_memory:
            self._db_target = f"file:shinsekai_pool_{uuid.uuid4().hex}?mode=memory&cache=shared"
            self._use_uri = True
            self._path: Path | None = None
        else:
            resolved = Path(db_path)
            resolved.parent.mkdir(parents=True, exist_ok=True)
            self._db_target = str(resolved)
            self._use_uri = False
            self._path = resolved

        custom_name = str(name).strip() if name is not None else ""
        self._name = custom_name or (
            "db.pool.memory" if self._is_memory else f"db.pool.{self._path.stem}"
        )

        self._lock = threading.RLock()
        self._local = threading.local()
        self._max_idle_connections = max(1, int(max_idle_connections))
        self._idle_connections: list[sqlite3.Connection] = []
        self._active_connections: set[sqlite3.Connection] = set()
        self._anchor_conn: sqlite3.Connection | None = None
        self._closed = False

        if self._is_memory:
            # Keep shared in-memory DB alive across pooled connections until close().
            self._anchor_conn = self._open_connection()

    @classmethod
    def share(cls, other: "SqliteConnectionPool", *, name: str | None = None) -> "SqliteConnectionPool":
        """Create a sibling pool on the same database target (shared :memory: DB)."""
        pool = cls.__new__(cls)
        pool._is_memory = other._is_memory
        pool._db_target = other._db_target
        pool._use_uri = other._use_uri
        pool._path = other._path
        pool._name = str(name).strip() if name else other._name
        pool._lock = threading.RLock()
        pool._local = threading.local()
        pool._max_idle_connections = other._max_idle_connections
        pool._idle_connections = []
        pool._active_connections = set()
        pool._anchor_conn = None
        pool._closed = False
        if pool._is_memory:
            pool._anchor_conn = pool._open_connection()
        return pool

    @property
    def name(self) -> str:
        return self._name

    @property
    def db_path(self) -> Path | None:
        return self._path

    @property
    def is_closed(self) -> bool:
        with self._lock:
            return self._closed

    @property
    def idle_connection_count(self) -> int:
        with self._lock:
            return len(self._idle_connections)

    @property
    def active_connection_count(self) -> int:
        with self._lock:
            return len(self._active_connections)

    def _open_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            self._db_target,
            uri=self._use_uri,
            timeout=5.0,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000")
        if not self._is_memory:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.execute("PRAGMA synchronous = NORMAL")
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    @contextlib.contextmanager
    def _borrow_conn(self) -> Iterator[sqlite3.Connection]:
        """Check out a pooled SQLite connection for the duration of an operation.

        Short-lived threads immediately return the connection to ``_idle_connections``
        on exit (or close excess connections beyond ``_max_idle_connections``).
        """
        reentrant = getattr(self._local, "borrowed_conn", None)
        if reentrant is not None:
            if self._closed:
                raise RuntimeError("SqliteConnectionPool is closed")
            yield reentrant
            return

        conn: sqlite3.Connection | None = None
        with self._lock:
            if self._closed:
                raise RuntimeError("SqliteConnectionPool is closed")
            if self._idle_connections:
                conn = self._idle_connections.pop()
                self._active_connections.add(conn)

        if conn is None:
            opened = self._open_connection()
            with self._lock:
                if self._closed:
                    with contextlib.suppress(Exception):
                        opened.close()
                    raise RuntimeError("SqliteConnectionPool is closed")
                self._active_connections.add(opened)
                conn = opened

        self._local.borrowed_conn = conn
        try:
            yield conn
        finally:
            with contextlib.suppress(AttributeError):
                delattr(self._local, "borrowed_conn")
            if conn.in_transaction:
                with contextlib.suppress(Exception):
                    conn.rollback()
            close_conn = False
            close_anchor: sqlite3.Connection | None = None
            with self._lock:
                self._active_connections.discard(conn)
                if self._closed or len(self._idle_connections) >= self._max_idle_connections:
                    close_conn = True
                else:
                    self._idle_connections.append(conn)
                if self._closed and not self._active_connections and self._anchor_conn is not None:
                    close_anchor = self._anchor_conn
                    self._anchor_conn = None
            if close_conn:
                with contextlib.suppress(Exception):
                    conn.close()
            if close_anchor is not None:
                with contextlib.suppress(Exception):
                    close_anchor.close()

    def _data_version(self, conn: sqlite3.Connection) -> int:
        row = conn.execute("PRAGMA data_version").fetchone()
        return int(row[0]) if row is not None else 0

    def close(self) -> None:
        conns_to_close: list[sqlite3.Connection] = []
        with self._lock:
            if self._closed:
                return
            self._closed = True
            conns_to_close.extend(self._idle_connections)
            self._idle_connections.clear()
            if not self._active_connections and self._anchor_conn is not None:
                conns_to_close.append(self._anchor_conn)
                self._anchor_conn = None
        seen: set[int] = set()
        for conn in conns_to_close:
            if id(conn) in seen:
                continue
            seen.add(id(conn))
            with contextlib.suppress(Exception):
                conn.close()


__all__ = ["SqliteConnectionPool"]
