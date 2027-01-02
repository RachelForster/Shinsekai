"""A turn moves the characters' mood only by what was heard, pinned to where it was admitted (R03).

Each scenario runs whole turns through the real playback ledger and session database; the mood a
turn leaves is read from the ``[Shinsekai:state]`` block of the next turn's request.
"""

from __future__ import annotations

import sqlite3

import pytest

from core.chat_history.character_state import HALF_LIFE_MS, MoodSource
from core.chat_history.character_state_store import CharacterStateStore
from test.unit.application.chat.character_state_stage import T0_MS, Stage, pin_branch
from test.unit.application.test_turn_schedule_workers import _isolate_app_runtime  # noqa: F401 - autouse

pytestmark = pytest.mark.unit

ONE_STEP = 0.35


@pytest.fixture
def stage(tmp_path):
    session = Stage(tmp_path)
    try:
        yield session
    finally:
        session.close()


def _heard(stage: Stage, *lines: tuple[str, str]) -> None:
    """One turn whose every line is directed with a mood and fully heard."""
    turn = stage.begin()
    for index, (dialog_id, mood) in enumerate(lines):
        stage.direct(turn, dialog_id, mood)
        stage.present(turn, dialog_id, f"{turn.history_turn_id}-{index}.wav")
    stage.complete(turn)


def test_an_interrupted_turn_keeps_the_mood_of_the_lines_that_were_heard(stage: Stage) -> None:
    turn = stage.begin()
    for dialog_id, mood in (("d1", "happy"), ("d2", "sad"), ("d3", "angry")):
        stage.direct(turn, dialog_id, mood)
    stage.backend.states["c.wav"] = "stop"
    stage.present(turn, "d1", "a.wav")
    stage.present(turn, "d2", "b.wav")
    stage.present(turn, "d3", "c.wav")  # the user cuts in while the third line plays
    stage.generation_done(turn)

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_a_line_left_unplayed_when_the_next_turn_starts_does_not_count(stage: Stage) -> None:
    turn = stage.begin()
    for dialog_id, mood in (("d1", "happy"), ("d2", "sad"), ("d3", "angry")):
        stage.direct(turn, dialog_id, mood)
    stage.present(turn, "d1", "a.wav")
    stage.present(turn, "d2", "b.wav")
    stage.runtime.chat_turn_service.mark_generation_complete(turn.handle)

    following = stage.begin()  # generation was done, but the third line was never shown
    stage.present(following, "n1", "")
    stage.complete(following)

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_half_a_line_cut_off_counts_only_by_its_said_segment(stage: Stage) -> None:
    turn = stage.begin()
    stage.direct(turn, "d1", "sad")
    stage.direct(turn, "d2", "angry")
    stage.backend.states["b.wav"] = "stop"
    stage.present(turn, "d1", "a.wav", index=0, final=False)
    stage.present(turn, "d1", "b.wav", index=1)  # cut off halfway through the line
    stage.generation_done(turn)

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}
    [state] = stage.stored().values()
    assert state.source == MoodSource(turn.history_turn_id, "d1", 0)


def test_a_turn_nobody_heard_changes_nothing(stage: Stage) -> None:
    turn = stage.begin()
    stage.direct(turn, "d1", "angry")
    stage.backend.states["a.wav"] = "stop"
    stage.present(turn, "d1", "a.wav")
    stage.generation_done(turn)

    assert stage.moods() == {}


def test_a_failed_write_is_tried_again_and_only_then_counts_as_done(stage: Stage, monkeypatch) -> None:
    failures = [sqlite3.OperationalError("database is locked")]
    write = CharacterStateStore.write_states

    def flaky(self, *args, **kwargs):
        if failures:
            raise failures.pop()
        return write(self, *args, **kwargs)

    monkeypatch.setattr(CharacterStateStore, "write_states", flaky)
    _heard(stage, ("d1", "sad"))
    assert failures == []  # the settled turn tried to write and failed

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_the_turn_writes_to_the_branch_it_was_admitted_on(stage: Stage, monkeypatch) -> None:
    pin_branch(monkeypatch, stage)
    turn = stage.begin()
    stage.direct(turn, "d1", "sad")
    stage.present(turn, "d1", "a.wav")
    stage.branch = "side"  # the active branch changes before the turn settles
    stage.complete(turn)

    assert stage.moods() == {}  # the side branch has no state of its own
    stage.branch = "main"
    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_a_turn_reverted_before_it_settled_leaves_the_mood_as_it_was(stage: Stage) -> None:
    _heard(stage, ("d1", "sad"))
    turn = stage.begin()
    stage.direct(turn, "d2", "happy")
    stage.present(turn, "d2", "b.wav")
    stage.revert_to_before(turn)
    stage.complete(turn)

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_rolling_back_returns_the_state_the_earlier_turn_left(stage: Stage) -> None:
    _heard(stage, ("d1", "sad"))
    turn = stage.begin()
    stage.direct(turn, "d2", "happy")
    stage.present(turn, "d2", "b.wav")
    stage.complete(turn)
    assert stage.moods() == {"Alice": ("happy", ONE_STEP)}

    stage.revert_to_before(turn)

    assert stage.moods() == {"Alice": ("sad", ONE_STEP)}


def test_a_late_settlement_does_not_override_a_newer_state(stage: Stage) -> None:
    older = stage.begin()
    stage.direct(older, "d1", "angry")
    stage.backend.states["b.wav"] = "stop"
    stage.present(older, "d1", "a.wav")
    stage.present(older, "d1b", "b.wav")  # interrupted; the reply is still being generated
    newer = stage.begin()
    stage.direct(newer, "d2", "happy")
    stage.present(newer, "d2", "c.wav")
    stage.complete(newer)

    stage.generation_done(older)  # the older turn settles last

    with stage.session._pool._borrow_conn() as conn:
        rows = conn.execute("SELECT source_turn_id FROM character_states").fetchall()
    assert [row[0] for row in rows] == [newer.history_turn_id]  # nothing was written for the older turn
    assert stage.moods() == {"Alice": ("happy", ONE_STEP)}


def test_the_mood_is_read_back_after_a_restart_faded_by_the_time_away(stage: Stage) -> None:
    _heard(stage, ("d1", "sad"))
    _heard(stage, ("d2", "sad"))
    stage.now_ms = T0_MS + HALF_LIFE_MS

    stage.restart()

    [(mood, intensity)] = stage.moods().values()
    assert mood == "sad" and intensity == pytest.approx(2 * ONE_STEP / 2, abs=0.01)


def test_two_characters_with_the_same_name_do_not_share_a_state(tmp_path) -> None:
    stage = Stage(tmp_path, characters=(("first-id", "Alice"),))
    try:
        _heard_by(stage, "first-id", "sad")
        stage.characters[0].name = "Alicia"  # renamed; a new character takes the old name
        stage.characters.append(type(stage.characters[0])(id="second-id", name="Alice"))
        stage.cast = ("Alice", "Alicia")
        stage.restart()
        assert stage.moods() == {"Alicia": ("sad", ONE_STEP)}

        _heard_by(stage, "second-id", "happy")
        assert stage.moods() == {"Alicia": ("sad", ONE_STEP), "Alice": ("happy", ONE_STEP)}

        del stage.characters[0]  # the renamed one is deleted: its state is not shown any more
        stage.cast = ("Alice",)
        stage.restart()
        assert stage.moods() == {"Alice": ("happy", ONE_STEP)}
    finally:
        stage.close()


def _heard_by(stage: Stage, character_id: str, mood: str) -> None:
    turn = stage.begin()
    stage.direct(turn, f"{character_id}-line", mood, character=character_id)
    stage.present(turn, f"{character_id}-line", f"{turn.history_turn_id}.wav")
    stage.complete(turn)
