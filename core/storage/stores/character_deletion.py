"""Deletion preferences live outside the editable/exportable character payload."""

from __future__ import annotations

import sqlite3

from config.models import SELF_PERSONA_ID
from core.storage.sqlite_engine import SqliteEngine


class CharacterLocked(ValueError):
    """Raised inside the transaction, before deleting a row or any assets."""


class PersonaRemoved(ValueError):
    """A write that still carries the persona's identity after it was deleted."""


class CharacterDeletion:
    """One row per character: ``removed=0`` locks it against deletion, ``removed=1`` marks the deleted persona."""

    def __init__(self, engine: SqliteEngine):
        self.engine = engine

    @staticmethod
    def migrate(db: sqlite3.Connection) -> None:
        db.execute("""
            CREATE TABLE IF NOT EXISTS character_deletion (
                character_id TEXT PRIMARY KEY,
                removed INTEGER NOT NULL DEFAULT 0
            )
        """)

    @property
    def persona_removed(self) -> bool:
        with self.engine.read_connection() as db:
            return db.execute(
                "SELECT 1 FROM character_deletion WHERE character_id=? AND removed=1",
                (SELF_PERSONA_ID,),
            ).fetchone() is not None

    def locked(self, key: str) -> bool:
        with self.engine.read_connection() as db:
            return self._locked(db, key)

    def locked_ids(self) -> list[str]:
        with self.engine.read_connection() as db:
            rows = db.execute("SELECT character_id FROM character_deletion WHERE removed=0").fetchall()
            return [row[0] for row in rows]

    @staticmethod
    def _locked(db: sqlite3.Connection, key: str) -> bool:
        return db.execute(
            "SELECT 1 FROM character_deletion WHERE character_id=? AND removed=0", (key,)
        ).fetchone() is not None

    def change(self, key: str, *, lock: bool) -> None:
        """Lock a character that exists, or take its lock away. Doing either twice changes nothing."""
        with self.engine.write_connection() as db:
            if not lock:
                db.execute("DELETE FROM character_deletion WHERE character_id=? AND removed=0", (key,))
            elif db.execute("SELECT 1 FROM characters WHERE id=?", (key,)).fetchone():
                db.execute("INSERT OR IGNORE INTO character_deletion(character_id) VALUES(?)", (key,))

    def before_remove(self, db: sqlite3.Connection, key: str) -> None:
        if self._locked(db, key):
            raise CharacterLocked("Character is locked against deletion")
        if key == SELF_PERSONA_ID:
            db.execute("INSERT OR IGNORE INTO character_deletion(character_id,removed) VALUES(?,1)", (key,))

    @staticmethod
    def refuse_stale(db: sqlite3.Connection) -> None:
        """A deleted persona comes back through ``restored`` alone, never through a late save."""
        if db.execute(
            "SELECT 1 FROM character_deletion WHERE character_id=? AND removed=1", (SELF_PERSONA_ID,)
        ).fetchone():
            raise PersonaRemoved("The persona was deleted")

    @staticmethod
    def restored(db: sqlite3.Connection) -> None:
        db.execute("DELETE FROM character_deletion WHERE character_id=? AND removed=1", (SELF_PERSONA_ID,))
