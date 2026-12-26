"""Character state rows in the session's ``history.db``, anchored to the turns they follow.

Every write is a row per character, keyed by the character's stable id and tied to a turn
(``turn_seq``) of a branch. Reading keeps only rows whose turn still exists on that branch, so
rolling the chat back (``truncate_after``) or deleting a branch rolls the character's state back
with it, without this module being told. Rows tied to turns that are gone are pruned on the next
write.

A write never goes back in time: a character that already has a state from a later turn of the
branch keeps it (a late settlement of an older turn is skipped for that character). Each written
row gets the next revision number of the session database.

The table is created on first use (``CREATE TABLE IF NOT EXISTS``), so older session databases
need no migration; nothing here touches the main database. A table left by the unreleased
name-keyed checkpoint build cannot be mapped to character ids and is replaced.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
import sqlite3
from typing import TYPE_CHECKING, Protocol, runtime_checkable

from core.chat_history.behavior_state_models import normalize_branch_id
from core.chat_history.character_state import CharacterState, MoodSource

if TYPE_CHECKING:
    from core.chat_history.sqlite_session_store import SqliteSessionStore

_CHARACTER_STATE_DDL = """
CREATE TABLE IF NOT EXISTS character_states (
    branch_id        TEXT NOT NULL,
    character_id     TEXT NOT NULL,
    turn_seq         INTEGER NOT NULL,
    revision         INTEGER NOT NULL DEFAULT 0,
    character_name   TEXT NOT NULL DEFAULT '',
    mood             TEXT NOT NULL DEFAULT 'calm',
    intensity        REAL NOT NULL DEFAULT 0,
    activity         TEXT NOT NULL DEFAULT '',
    updated_at_ms    INTEGER NOT NULL DEFAULT 0,
    source_turn_id   TEXT NOT NULL DEFAULT '',
    source_dialog_id TEXT NOT NULL DEFAULT '',
    source_segment   INTEGER NOT NULL DEFAULT -1,
    PRIMARY KEY (branch_id, character_id, turn_seq)
);
"""

_LIVE_ROWS = (
    "FROM character_states AS s "
    "JOIN turns AS t ON t.seq = s.turn_seq AND t.branch_id = s.branch_id "
    "WHERE s.branch_id = ?"
)


def ensure_character_state_schema(conn: sqlite3.Connection) -> None:
    """Create the ``character_states`` table if this session database has none yet."""
    columns = {str(row[1]) for row in conn.execute("PRAGMA table_info(character_states)")}
    if columns and "character_id" not in columns:
        conn.execute("DROP TABLE character_states")
    conn.executescript(_CHARACTER_STATE_DDL)


@dataclass(frozen=True, slots=True)
class StateWrite:
    """What one write did.

    ``anchor`` is the turn the rows follow (0: that turn is not on the branch, nothing was
    written and nothing ever will be for it). ``written`` are the saved states with their
    revisions; ``stale`` the character ids skipped because a later turn already set their state.
    """

    anchor: int = 0
    written: tuple[CharacterState, ...] = ()
    stale: tuple[str, ...] = ()


@runtime_checkable
class CharacterStatePort(Protocol):
    """Read and write the latest state of each character on one branch, keyed by character id."""

    def read_states(self, branch_id: str = "main") -> Mapping[str, CharacterState]: ...

    def write_states(
        self,
        states: Iterable[CharacterState],
        *,
        branch_id: str,
        turn_seq: int,
    ) -> StateWrite: ...


class CharacterStateStore:
    """:class:`CharacterStatePort` over a session's ``SqliteSessionStore``."""

    def __init__(self, session_store: SqliteSessionStore) -> None:
        self._session_store = session_store
        with session_store._write_lock:
            with session_store._pool._borrow_conn() as conn:
                ensure_character_state_schema(conn)
                conn.commit()

    def read_states(self, branch_id: str = "main") -> dict[str, CharacterState]:
        """Each character's latest state among the rows whose turn is still on ``branch_id``."""
        b = normalize_branch_id(branch_id)
        with self._session_store._pool._borrow_conn() as conn:
            rows = conn.execute(
                "SELECT s.* " + _LIVE_ROWS + " ORDER BY s.character_id ASC, s.turn_seq DESC, s.revision DESC",
                (b,),
            ).fetchall()
        states: dict[str, CharacterState] = {}
        for row in rows:
            character_id = str(row["character_id"] or "")
            if character_id and character_id not in states:
                states[character_id] = _state_of(row)
        return states

    def write_states(
        self,
        states: Iterable[CharacterState],
        *,
        branch_id: str,
        turn_seq: int,
    ) -> StateWrite:
        """Save ``states`` after turn ``turn_seq`` of ``branch_id``, all in one transaction.

        Rewriting the same turn replaces its row (a retried write is idempotent). Database errors
        propagate with nothing written, so the caller may try again.
        """
        b = normalize_branch_id(branch_id)
        items = [state for state in states if str(state.character_id or "").strip()]
        with self._session_store._write_lock:
            with self._session_store._pool._borrow_conn() as conn:
                anchor = self._anchor(conn, b, turn_seq)
                if anchor <= 0 or not items:
                    return StateWrite(anchor=anchor)
                revision = int(conn.execute("SELECT COALESCE(MAX(revision), 0) FROM character_states").fetchone()[0])
                written: list[CharacterState] = []
                stale: list[str] = []
                for state in items:
                    character_id = str(state.character_id).strip()
                    if self._latest_turn(conn, b, character_id) > anchor:
                        stale.append(character_id)
                        continue
                    revision += 1
                    saved = replace(state, character_id=character_id, revision=revision)
                    conn.execute(
                        "INSERT INTO character_states("
                        "branch_id, character_id, turn_seq, revision, character_name, mood, intensity, "
                        "activity, updated_at_ms, source_turn_id, source_dialog_id, source_segment"
                        ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                        "ON CONFLICT(branch_id, character_id, turn_seq) DO UPDATE SET "
                        "revision = excluded.revision, character_name = excluded.character_name, "
                        "mood = excluded.mood, intensity = excluded.intensity, activity = excluded.activity, "
                        "updated_at_ms = excluded.updated_at_ms, source_turn_id = excluded.source_turn_id, "
                        "source_dialog_id = excluded.source_dialog_id, source_segment = excluded.source_segment",
                        (
                            b,
                            character_id,
                            anchor,
                            revision,
                            str(saved.character_name or ""),
                            str(saved.mood),
                            float(saved.intensity),
                            str(saved.activity or ""),
                            int(saved.updated_at_ms),
                            str(saved.source.history_turn_id or ""),
                            str(saved.source.dialog_id or ""),
                            int(saved.source.segment_index),
                        ),
                    )
                    written.append(saved)
                conn.execute(
                    "DELETE FROM character_states WHERE branch_id = ? "
                    "AND turn_seq NOT IN (SELECT seq FROM turns WHERE branch_id = ?)",
                    (b, b),
                )
                conn.commit()
        return StateWrite(anchor=anchor, written=tuple(written), stale=tuple(stale))

    @staticmethod
    def _anchor(conn: sqlite3.Connection, branch_id: str, turn_seq: int) -> int:
        row = conn.execute(
            "SELECT seq FROM turns WHERE branch_id = ? AND seq = ?",
            (branch_id, int(turn_seq)),
        ).fetchone()
        return int(row["seq"]) if row is not None else 0

    @staticmethod
    def _latest_turn(conn: sqlite3.Connection, branch_id: str, character_id: str) -> int:
        row = conn.execute(
            "SELECT COALESCE(MAX(s.turn_seq), 0) " + _LIVE_ROWS + " AND s.character_id = ?",
            (branch_id, character_id),
        ).fetchone()
        return int(row[0] or 0)


def _state_of(row: sqlite3.Row) -> CharacterState:
    return CharacterState(
        character_id=str(row["character_id"] or ""),
        character_name=str(row["character_name"] or ""),
        mood=str(row["mood"] or ""),
        intensity=float(row["intensity"] or 0.0),
        activity=str(row["activity"] or ""),
        updated_at_ms=int(row["updated_at_ms"] or 0),
        revision=int(row["revision"] or 0),
        source=MoodSource(
            history_turn_id=str(row["source_turn_id"] or ""),
            dialog_id=str(row["source_dialog_id"] or ""),
            segment_index=int(row["source_segment"] if row["source_segment"] is not None else -1),
        ),
    )


__all__ = [
    "CharacterStatePort",
    "CharacterStateStore",
    "StateWrite",
    "ensure_character_state_schema",
]
