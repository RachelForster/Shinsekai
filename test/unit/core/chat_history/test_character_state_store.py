"""Character state rows live in history.db, keyed by character id, and follow their turns."""

from __future__ import annotations

from pathlib import Path

import pytest

from core.chat_history.character_state import CharacterState, MoodSource
from core.chat_history.character_state_store import (
    CharacterStatePort,
    CharacterStateStore,
    StateWrite,
)
from core.chat_history.sqlite_session_store import SqliteSessionStore


@pytest.fixture
def session_store(tmp_path: Path):
    session_dir = tmp_path / "chat_session"
    session_dir.mkdir()
    store = SqliteSessionStore(session_dir / "history.db")
    try:
        yield store
    finally:
        store.close()


def _turn(store: SqliteSessionStore, role: str, text: str, *, branch: str = "main") -> int:
    return store.append_raw_message({"role": role, "content": text}, branch_id=branch).seq


def _state(character_id: str, mood: str, intensity: float, at: int = 1000, *, name: str = "") -> CharacterState:
    return CharacterState(character_id, name or character_id.title(), mood, intensity, updated_at_ms=at)


def _moods(states: CharacterStateStore, branch: str = "main") -> dict[str, str]:
    return {key: state.mood for key, state in states.read_states(branch).items()}


def test_store_satisfies_the_port(session_store: SqliteSessionStore) -> None:
    assert isinstance(CharacterStateStore(session_store), CharacterStatePort)


def test_round_trip_keeps_the_latest_state_per_character_with_its_source(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    _turn(session_store, "user", "hi")
    first = _turn(session_store, "assistant", "hmph")
    source = MoodSource("turn-a", "dialog-1", 2)
    alice = CharacterState("alice", "Alice", "sulky", 0.35, updated_at_ms=1000, source=source)
    result = states.write_states([alice, _state("bob", "happy", 0.2)], branch_id="main", turn_seq=first)
    assert result.anchor == first and result.stale == ()
    assert [state.revision for state in result.written] == [1, 2]
    _turn(session_store, "user", "sorry")
    second = _turn(session_store, "assistant", "fine")
    later = states.write_states([_state("alice", "sulky", 0.6, at=2000)], branch_id="main", turn_seq=second)

    read = states.read_states("main")
    assert read["alice"] == later.written[0] and read["alice"].revision == 3
    assert read["alice"].source == MoodSource()
    assert read["bob"].mood == "happy" and read["bob"].character_name == "Bob"
    states.write_states([alice], branch_id="main", turn_seq=second)
    assert states.read_states()["alice"].source == source


def test_nothing_is_written_without_a_turn_to_follow(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    assert states.write_states([_state("alice", "sad", 0.3)], branch_id="main", turn_seq=1) == StateWrite()
    seq = _turn(session_store, "user", "hi")
    assert states.write_states([], branch_id="main", turn_seq=seq) == StateWrite(anchor=seq)
    assert states.write_states([_state("alice", "sad", 0.3)], branch_id="main", turn_seq=999).anchor == 0
    assert states.write_states([_state("", "sad", 0.3)], branch_id="main", turn_seq=seq).written == ()
    assert states.read_states() == {}


def test_a_later_state_is_never_overwritten_by_an_older_turn(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    older = _turn(session_store, "assistant", "first reply")
    newer = _turn(session_store, "assistant", "second reply")
    states.write_states([_state("alice", "happy", 0.3)], branch_id="main", turn_seq=newer)

    late = states.write_states(
        [_state("alice", "angry", 0.35), _state("bob", "shy", 0.2)], branch_id="main", turn_seq=older
    )

    assert late.stale == ("alice",) and [state.character_id for state in late.written] == ["bob"]
    assert _moods(states) == {"alice": "happy", "bob": "shy"}


def test_rolling_the_chat_back_rolls_the_state_back(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    _turn(session_store, "user", "hi")
    first = _turn(session_store, "assistant", "hello")
    states.write_states([_state("alice", "happy", 0.3)], branch_id="main", turn_seq=first)
    second_user = _turn(session_store, "user", "you are annoying")
    second = _turn(session_store, "assistant", "hmph")
    states.write_states([_state("alice", "sulky", 0.35)], branch_id="main", turn_seq=second)
    assert _moods(states) == {"alice": "sulky"}

    session_store.truncate_after(second_user - 1, branch_id="main")
    assert _moods(states) == {"alice": "happy"}

    session_store.truncate_after(0, branch_id="main")
    assert states.read_states() == {}


def test_rows_of_removed_turns_are_pruned_and_revisions_still_move_forward(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    _turn(session_store, "user", "hi")
    gone = _turn(session_store, "assistant", "hmph")
    states.write_states([_state("alice", "angry", 0.35)], branch_id="main", turn_seq=gone)
    session_store.truncate_after(0, branch_id="main")
    _turn(session_store, "user", "again")
    kept = _turn(session_store, "assistant", "hello")
    assert kept > gone  # sequence numbers are never reused
    written = states.write_states([_state("bob", "calm", 0.0)], branch_id="main", turn_seq=kept).written

    with session_store._pool._borrow_conn() as conn:
        rows = conn.execute("SELECT character_id, turn_seq FROM character_states").fetchall()
    assert [(row["character_id"], row["turn_seq"]) for row in rows] == [("bob", kept)]
    assert "alice" not in states.read_states()
    assert written[0].revision == 2


def test_branches_keep_their_own_state(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    main_seq = _turn(session_store, "assistant", "main line")
    side_seq = _turn(session_store, "assistant", "side line", branch="side")
    states.write_states([_state("alice", "happy", 0.3)], branch_id="main", turn_seq=main_seq)
    states.write_states([_state("alice", "sad", 0.3)], branch_id="side", turn_seq=side_seq)
    assert states.write_states([_state("alice", "angry", 0.3)], branch_id="side", turn_seq=main_seq).anchor == 0

    assert _moods(states, "main") == {"alice": "happy"}
    assert _moods(states, "side") == {"alice": "sad"}


def test_two_characters_sharing_a_name_keep_separate_states(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    seq = _turn(session_store, "assistant", "hi")
    states.write_states(
        [_state("old-alice", "sulky", 0.3, name="Alice"), _state("new-alice", "happy", 0.2, name="Alice")],
        branch_id="main",
        turn_seq=seq,
    )

    read = states.read_states()
    assert {key: (state.character_name, state.mood) for key, state in read.items()} == {
        "old-alice": ("Alice", "sulky"),
        "new-alice": ("Alice", "happy"),
    }


def test_state_survives_reopening_the_database(tmp_path: Path) -> None:
    db_path = tmp_path / "chat_session" / "history.db"
    db_path.parent.mkdir()
    first = SqliteSessionStore(db_path)
    try:
        seq = _turn(first, "assistant", "hmph")
        CharacterStateStore(first).write_states([_state("alice", "sulky", 0.5)], branch_id="main", turn_seq=seq)
    finally:
        first.close()
    reopened = SqliteSessionStore(db_path)
    try:
        assert CharacterStateStore(reopened).read_states()["alice"].intensity == pytest.approx(0.5)
        CharacterStateStore(reopened)  # the schema is created once and reused
    finally:
        reopened.close()


def test_rewriting_the_same_turn_replaces_the_row(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    seq = _turn(session_store, "assistant", "hmph")
    states.write_states([_state("alice", "sulky", 0.2)], branch_id="main", turn_seq=seq)
    again = states.write_states([_state("alice", "sulky", 0.5, at=3000)], branch_id="main", turn_seq=seq)
    assert again.stale == ()
    assert states.read_states()["alice"] == again.written[0]
    assert again.written[0].intensity == 0.5 and again.written[0].revision == 2


def test_a_failed_write_leaves_nothing_behind(session_store: SqliteSessionStore) -> None:
    states = CharacterStateStore(session_store)
    seq = _turn(session_store, "assistant", "hmph")

    broken = CharacterState("bob", "Bob", "sad", 0.2, updated_at_ms="x")  # type: ignore[arg-type]

    with pytest.raises(ValueError):
        states.write_states([_state("alice", "sulky", 0.2), broken], branch_id="main", turn_seq=seq)

    assert states.read_states() == {}  # the first row went back with the transaction
    assert states.write_states([_state("alice", "sulky", 0.2)], branch_id="main", turn_seq=seq).written


def test_a_table_from_the_name_keyed_checkpoint_build_is_replaced(tmp_path: Path) -> None:
    db_path = tmp_path / "chat_session" / "history.db"
    db_path.parent.mkdir()
    store = SqliteSessionStore(db_path)
    try:
        with store._pool._borrow_conn() as conn:
            conn.execute(
                "CREATE TABLE character_states (branch_id TEXT NOT NULL, turn_seq INTEGER NOT NULL, "
                "character_name TEXT NOT NULL, mood TEXT NOT NULL DEFAULT 'calm', intensity REAL NOT NULL DEFAULT 0, "
                "activity TEXT NOT NULL DEFAULT '', updated_at_ms INTEGER NOT NULL DEFAULT 0, "
                "PRIMARY KEY (branch_id, character_name, turn_seq))"
            )
            conn.execute("INSERT INTO character_states VALUES ('main', 1, 'Alice', 'sad', 0.5, '', 0)")
            conn.commit()
        states = CharacterStateStore(store)
        seq = _turn(store, "assistant", "hi")
        assert states.read_states() == {}
        assert states.write_states([_state("alice", "shy", 0.2)], branch_id="main", turn_seq=seq).written
    finally:
        store.close()
