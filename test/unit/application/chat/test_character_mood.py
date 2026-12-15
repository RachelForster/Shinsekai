"""The character state keeper: one snapshot per admitted turn, mood changes only from heard lines."""

from __future__ import annotations

from pathlib import Path
import sqlite3
from types import SimpleNamespace
from typing import Any

import pytest

from application.chat.capabilities.character_mood import CharacterStateKeeper
from application.chat.capabilities.character_mood_commits import MAX_ATTEMPTS, MoodCommits
from core.chat_history.character_state import CharacterState
from core.chat_history.character_state_store import CharacterStateStore
from core.chat_history.sqlite_session_store import SqliteSessionStore
from core.messaging.playback_ledger import SegmentRecord, SegmentState, TurnSettlement
from core.messaging.turn_identity import SegmentKey, SessionScope

pytestmark = pytest.mark.unit

NOW = 1_800_000_000_000
SCOPE = SessionScope("session")


class _Flaky:
    """A real store whose next writes fail as scripted; ``None`` stands for a store not open."""

    def __init__(self, store: CharacterStateStore) -> None:
        self.store = store
        self.failures: list[Exception | None] = []
        self.writes = 0

    def __call__(self) -> Any:
        if self.failures and self.failures[0] is None:
            self.failures.pop(0)
            return None
        return self

    def read_states(self, branch_id: str = "main") -> Any:
        return self.store.read_states(branch_id)

    def write_states(self, states: Any, *, branch_id: str, turn_seq: int) -> Any:
        self.writes += 1
        if self.failures:
            raise self.failures.pop(0)  # type: ignore[misc]
        return self.store.write_states(states, branch_id=branch_id, turn_seq=turn_seq)


@pytest.fixture
def session(tmp_path: Path):
    (tmp_path / "s").mkdir()
    store = SqliteSessionStore(tmp_path / "s" / "history.db")
    try:
        yield store
    finally:
        store.close()


@pytest.fixture
def flaky(session: SqliteSessionStore) -> _Flaky:
    return _Flaky(CharacterStateStore(session))


def _keeper(flaky: _Flaky, **kwargs: Any) -> CharacterStateKeeper:
    names = {"alice": "Alice", "bob": "Bob"}
    kwargs.setdefault("name_of", lambda character_id: names.get(character_id))
    kwargs.setdefault("clock_ms", lambda: NOW)
    return CharacterStateKeeper(store=flaky, **kwargs)


def _reply(session: SqliteSessionStore, branch: str = "main") -> int:
    session.append_raw_message({"role": "user", "content": "hi"}, branch_id=branch)
    return session.append_raw_message({"role": "assistant", "content": "..."}, branch_id=branch).seq


def _line(turn_id: int, dialog_id: str, **extra: Any) -> SimpleNamespace:
    return SimpleNamespace(turn_id=turn_id, dialog_id=dialog_id, scripted=extra.pop("scripted", False))


def _say(keeper: CharacterStateKeeper, turn_id: int, dialog_id: str, mood: Any, character: str = "alice") -> None:
    question = keeper.mood_question(character)
    assert question is not None
    question[1](_line(turn_id, dialog_id), mood, 0.9)


def _settled(turn_id: int, history_turn_id: str, *said: tuple[str, int], seq: int | None = None, **kw: Any):
    records = tuple(
        SegmentRecord(SegmentKey(SCOPE, turn_id, dialog_id, index), voice_expected=True, state=SegmentState.FINISHED)
        for dialog_id, index in said
    )
    spoken = tuple(dict.fromkeys(dialog_id for dialog_id, _index in said))
    return TurnSettlement(
        session=SCOPE, turn_id=turn_id, history_turn_id=history_turn_id, outcome=kw.pop("outcome", "completed"),
        segments=records, spoken_dialog_ids=spoken, complete_dialog_ids=spoken, reply_turn_seq=seq, **kw,
    )


def _moods(flaky: _Flaky, branch: str = "main") -> dict[str, tuple[str, float]]:
    return {key: (state.mood, round(state.intensity, 2)) for key, state in flaky.read_states(branch).items()}


def test_the_snapshot_is_read_once_at_admission_for_the_reply_and_the_director(flaky, session) -> None:
    seq = _reply(session)
    flaky.store.write_states([CharacterState("alice", "Alice", "sulky", 0.6, updated_at_ms=NOW)], branch_id="main",
                             turn_seq=seq)
    keeper = _keeper(flaky)
    [state] = keeper.admit(1, "h1")
    flaky.store.write_states([CharacterState("alice", "Alice", "happy", 0.9, updated_at_ms=NOW)], branch_id="main",
                             turn_seq=seq)

    assert keeper.snapshot() == (state,) and state.mood == "sulky"
    assert keeper.director_state("alice") == '{"character":"Alice","mood":"sulky","intensity":0.6}'
    assert keeper.director_state("Alice") == ""  # looked up by id, never by name


def test_per_character_the_last_heard_suggestion_counts(flaky, session) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _say(keeper, 1, "d1", "sad")
    _say(keeper, 1, "d2", "happy", character="bob")
    _say(keeper, 1, "d3", "angry")
    _say(keeper, 1, "d4", "shy", character="bob")

    keeper.settle(_settled(1, "h1", ("d1", 0), ("d2", 1), ("d3", 0)))

    assert _moods(flaky) == {"alice": ("angry", 0.35), "bob": ("happy", 0.35)}
    assert flaky.read_states()["bob"].source.segment_index == 1


@pytest.mark.parametrize(
    "settlement",
    [
        _settled(1, "h1", ("d1", 0), provisional=True),
        _settled(1, "h1", ("d1", 0), origin="external"),
        _settled(1, "another", ("d1", 0)),
        _settled(2, "h2", ("d1", 0)),
    ],
    ids=["provisional", "novel-theater", "other-history-turn", "turn-never-admitted"],
)
def test_settlements_that_are_not_this_turns_final_word_change_nothing(flaky, session, settlement) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _say(keeper, 1, "d1", "sad")

    keeper.settle(settlement)

    assert flaky.writes == 0 and _moods(flaky) == {}


def test_a_turn_settles_once(flaky, session) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _say(keeper, 1, "d1", "sad")
    keeper.settle(_settled(1, "h1", ("d1", 0)))
    keeper.settle(_settled(1, "h1", ("d1", 0)))

    assert flaky.writes == 1


def test_scripted_lines_unknown_moods_and_unnamed_characters_are_not_kept(flaky, session) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _moods_asked, sink = keeper.mood_question("alice")
    sink(_line(1, "d1", scripted=True), "sad", 0.9)
    sink(_line(1, "d2"), "furious", 0.9)
    sink(_line(1, "d3"), "", 0.9)
    assert keeper.mood_question("stranger") is None and keeper.mood_question("") is None

    keeper.settle(_settled(1, "h1", ("d1", 0), ("d2", 0), ("d3", 0)))

    assert flaky.writes == 0


def test_a_session_behavior_keeps_no_state_and_asks_no_mood(flaky, session) -> None:
    keeper = _keeper(flaky, behavior_bound=lambda: True)

    assert keeper.admit(1, "h1") == () and keeper.mood_question("alice") is None
    keeper.note_reply(_reply(session))
    keeper.record(_line(1, "d1"), "alice", "sad", 0.9)
    keeper.settle(_settled(1, "h1", ("d1", 0)))
    assert flaky.writes == 0


def test_without_a_stored_reply_nothing_is_written(flaky, session) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    _say(keeper, 1, "d1", "sad")

    keeper.settle(_settled(1, "h1", ("d1", 0)))

    assert flaky.writes == 0


def test_the_settled_reply_row_wins_over_the_one_noted_while_generating(flaky, session) -> None:
    keeper = _keeper(flaky)
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    settled_seq = _reply(session)
    _say(keeper, 1, "d1", "sad")

    keeper.settle(_settled(1, "h1", ("d1", 0), seq=settled_seq))

    with session._pool._borrow_conn() as conn:
        assert conn.execute("SELECT turn_seq FROM character_states").fetchone()[0] == settled_seq


def test_failed_writes_wait_in_turn_order_and_are_done_only_once_written(flaky, session) -> None:
    keeper = _keeper(flaky)
    # fails when the first turn settles, at the next admission (database not open) and when the second settles
    flaky.failures = [sqlite3.OperationalError("locked"), None, sqlite3.OperationalError("locked")]
    for turn_id, mood in ((1, "sad"), (2, "sad")):
        keeper.admit(turn_id, f"h{turn_id}")
        keeper.note_reply(_reply(session))
        _say(keeper, turn_id, "d", mood)
        keeper.settle(_settled(turn_id, f"h{turn_id}", ("d", 0)))
    assert keeper.commits.waiting == 2 and _moods(flaky) == {}

    keeper.admit(3, "h3")  # the next admission tries again, oldest first

    assert keeper.commits.waiting == 0 and _moods(flaky) == {"alice": ("sad", 0.7)}
    [state] = keeper.snapshot()
    assert (state.mood, round(state.intensity, 2), state.revision) == ("sad", 0.7, 2)


def test_a_write_that_keeps_failing_is_given_up_and_lets_the_next_through(flaky, session) -> None:
    keeper = _keeper(flaky)
    flaky.failures = [sqlite3.OperationalError("locked")] * MAX_ATTEMPTS
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _say(keeper, 1, "d", "angry")
    keeper.settle(_settled(1, "h1", ("d", 0)))
    keeper.admit(2, "h2")
    keeper.note_reply(_reply(session))
    _say(keeper, 2, "d", "shy")
    keeper.settle(_settled(2, "h2", ("d", 0)))
    for turn_id in range(3, 3 + MAX_ATTEMPTS):
        keeper.admit(turn_id, f"h{turn_id}")

    assert keeper.commits.waiting == 0 and _moods(flaky) == {"alice": ("shy", 0.35)}


def test_shutdown_writes_what_settled(flaky, session) -> None:
    keeper = _keeper(flaky)
    flaky.failures = [sqlite3.OperationalError("locked")]
    keeper.admit(1, "h1")
    keeper.note_reply(_reply(session))
    _say(keeper, 1, "d1", "tired")
    keeper.settle(_settled(1, "h1", ("d1", 0)))

    keeper.close()

    assert _moods(flaky) == {"alice": ("tired", 0.35)}


def test_commits_skip_a_turn_already_waiting(flaky, session) -> None:
    from application.chat.capabilities.character_mood_commits import MoodChange, SettledMood
    from core.chat_history.character_state import MoodSource, MoodSuggestion

    commits = MoodCommits(lambda: None)
    change = MoodChange("alice", "Alice", MoodSuggestion("sad", 0.5), NOW, MoodSource("h1", "d1", 0))
    commits.add(SettledMood("h1", "main", 4, (change,)))
    commits.add(SettledMood("h1", "main", 4, (change,)))
    commits.flush()

    assert commits.waiting == 1
