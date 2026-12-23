"""Deletion preferences live outside the editable/exportable character payload."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3

from config.models import SELF_PERSONA_ID
from core.storage.sqlite_engine import SqliteEngine

_ITERATIONS = 600_000


class CharacterLocked(ValueError):
    """Raised inside the transaction, before deleting a row or any assets."""


class PersonaRemoved(ValueError):
    """A write that still carries the persona's identity after it was deleted."""


class CharacterDeletion:
    def __init__(self, engine: SqliteEngine):
        self.engine = engine

    @staticmethod
    def migrate(db: sqlite3.Connection) -> None:
        db.execute("""
            CREATE TABLE IF NOT EXISTS character_deletion (
                character_id TEXT PRIMARY KEY,
                salt BLOB, verifier BLOB, iterations INTEGER,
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
            return self._guard(db, key) is not None

    @staticmethod
    def _guard(db: sqlite3.Connection, key: str):
        return db.execute(
            "SELECT salt, verifier, iterations FROM character_deletion WHERE character_id=? AND verifier IS NOT NULL",
            (key,),
        ).fetchone()

    def change(self, key: str, *, lock: bool, password: str) -> bool:
        if not isinstance(password, str) or not password.strip() or len(password) > 128:
            raise ValueError("Invalid character lock password")
        # Derive outside the write transaction. Compare the same verifier again on update.
        with self.engine.read_connection() as db:
            current = self._guard(db, key)
        if lock == (current is not None):
            return False
        salt, expected, rounds = (secrets.token_bytes(16), None, _ITERATIONS) if lock else current
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)
        if not lock and not hmac.compare_digest(digest, expected):
            return False
        with self.engine.write_connection() as db:
            if lock:
                if not db.execute("SELECT 1 FROM characters WHERE id=?", (key,)).fetchone():
                    return False
                result = db.execute(
                    "INSERT OR IGNORE INTO character_deletion(character_id,salt,verifier,iterations) VALUES(?,?,?,?)",
                    (key, salt, digest, rounds),
                )
            else:
                result = db.execute(
                    "DELETE FROM character_deletion WHERE character_id=? AND verifier=?", (key, expected)
                )
            return result.rowcount == 1

    def before_remove(self, db: sqlite3.Connection, key: str) -> None:
        if self._guard(db, key) is not None:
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
