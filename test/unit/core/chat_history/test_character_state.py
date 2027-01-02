"""Mood rules: suggestions are validated, feelings fade with time and move only a step at a time."""

from __future__ import annotations

import pytest

from core.chat_history.character_state import (
    CALM,
    CALM_BELOW,
    DEFAULT_SUGGESTED_INTENSITY,
    HALF_LIFE_MS,
    MAX_STEP,
    MOODS,
    CharacterState,
    MoodSource,
    MoodSuggestion,
    decayed,
    merged,
    mood_suggestion,
)

T0 = 1_700_000_000_000


def _state(mood: str = "sulky", intensity: float = 0.8, at: int = T0) -> CharacterState:
    return CharacterState("alice-id", "Alice", mood=mood, intensity=intensity, activity="reading", updated_at_ms=at)


def test_moods_are_fixed_ascii_values_with_calm_first() -> None:
    assert MOODS[0] == CALM
    assert all(mood.isascii() and mood == mood.lower() for mood in MOODS)
    assert len(set(MOODS)) == len(MOODS)


@pytest.mark.parametrize(
    ("raw_mood", "raw_intensity", "expected"),
    [
        ("sulky", 0.7, MoodSuggestion("sulky", 0.7)),
        (" Happy ", "0.4", MoodSuggestion("happy", 0.4)),
        ("calm", 0, MoodSuggestion("calm", 0.0)),
        ("angry", 3, MoodSuggestion("angry", 1.0)),
        ("sad", -2, MoodSuggestion("sad", 0.0)),
        ("shy", None, MoodSuggestion("shy", DEFAULT_SUGGESTED_INTENSITY)),
        ("shy", "a lot", MoodSuggestion("shy", DEFAULT_SUGGESTED_INTENSITY)),
        ("shy", True, MoodSuggestion("shy", DEFAULT_SUGGESTED_INTENSITY)),
        ("shy", float("nan"), MoodSuggestion("shy", DEFAULT_SUGGESTED_INTENSITY)),
    ],
)
def test_suggestions_are_normalized_and_clamped(raw_mood: object, raw_intensity: object, expected: MoodSuggestion) -> None:
    assert mood_suggestion(raw_mood, raw_intensity) == expected


@pytest.mark.parametrize("raw_mood", ["", "   ", "furious", "sulky!", None, 3, ["sulky"]])
def test_unknown_or_empty_moods_are_rejected(raw_mood: object) -> None:
    assert mood_suggestion(raw_mood, 0.5) is None


def test_intensity_halves_every_half_hour() -> None:
    later = decayed(_state(intensity=0.8), now_ms=T0 + HALF_LIFE_MS)
    assert later.mood == "sulky"
    assert later.intensity == pytest.approx(0.4)
    assert later.updated_at_ms == T0 + HALF_LIFE_MS
    assert later.activity == "reading"
    assert decayed(_state(intensity=0.8), now_ms=T0 + 2 * HALF_LIFE_MS).intensity == pytest.approx(0.2)


def test_faded_mood_returns_to_calm() -> None:
    gone = decayed(_state(intensity=0.8), now_ms=T0 + 3 * HALF_LIFE_MS)
    assert gone.mood == CALM
    assert gone.intensity == 0.0
    assert gone.activity == "reading"


def test_no_fade_without_timestamp_or_with_a_clock_that_moved_back() -> None:
    assert decayed(_state(at=0), now_ms=T0) == _state(at=0)
    assert decayed(_state(), now_ms=T0 - 1000) == _state()
    assert decayed(_state(), now_ms=T0) == _state()


def test_weak_or_unknown_moods_read_as_calm() -> None:
    assert decayed(_state(intensity=CALM_BELOW / 2), now_ms=T0).mood == CALM
    assert decayed(_state(mood="furious"), now_ms=T0).mood == CALM


def test_same_mood_moves_toward_the_suggestion_by_at_most_one_step() -> None:
    assert merged(_state(intensity=0.4), MoodSuggestion("sulky", 1.0), now_ms=T0 + 5).intensity == pytest.approx(
        0.4 + MAX_STEP
    )
    assert merged(_state(intensity=0.4), MoodSuggestion("sulky", 0.5), now_ms=T0).intensity == pytest.approx(0.5)
    assert merged(_state(intensity=0.9), MoodSuggestion("sulky", 0.2), now_ms=T0).intensity == pytest.approx(
        0.9 - MAX_STEP
    )


def test_a_different_mood_first_wears_the_current_one_down() -> None:
    worn = merged(_state(intensity=0.8), MoodSuggestion("happy", 0.9), now_ms=T0 + 5)
    assert worn.mood == "sulky"
    assert worn.intensity == pytest.approx(0.8 - MAX_STEP)
    assert worn.updated_at_ms == T0 + 5
    turned = merged(_state(intensity=0.3), MoodSuggestion("happy", 0.9), now_ms=T0)
    assert turned.mood == "happy"
    assert turned.intensity == pytest.approx(MAX_STEP)


def test_from_calm_a_new_mood_starts_at_most_one_step_strong() -> None:
    calm = CharacterState("alice-id", "Alice")
    assert merged(calm, MoodSuggestion("shy", 0.9), now_ms=T0) == CharacterState(
        "alice-id", "Alice", mood="shy", intensity=MAX_STEP, updated_at_ms=T0
    )
    assert merged(calm, MoodSuggestion("shy", 0.2), now_ms=T0).intensity == pytest.approx(0.2)


def test_calm_suggestion_lets_the_mood_settle() -> None:
    settling = merged(_state(intensity=0.8), MoodSuggestion(CALM, 0.0), now_ms=T0)
    assert settling.mood == "sulky"
    assert settling.intensity == pytest.approx(0.8 - MAX_STEP)
    settled = merged(_state(intensity=0.4), MoodSuggestion(CALM, 0.0), now_ms=T0)
    assert settled.mood == CALM
    assert settled.intensity == 0.0
    assert settled.activity == "reading"


def test_one_remark_never_flips_a_strong_mood_into_its_opposite() -> None:
    state = _state(mood="angry", intensity=1.0)
    state = merged(state, MoodSuggestion("happy", 1.0), now_ms=T0)
    assert state.mood == "angry"
    state = merged(state, MoodSuggestion("happy", 1.0), now_ms=T0)
    state = merged(state, MoodSuggestion("happy", 1.0), now_ms=T0)
    assert state.mood == "happy"
    assert state.intensity <= MAX_STEP


def test_the_rules_keep_who_the_state_belongs_to_and_where_it_came_from() -> None:
    source = MoodSource("turn-1", "dialog-2", 1)
    state = CharacterState("alice-id", "Alice", "sulky", 0.8, updated_at_ms=T0, revision=4, source=source)

    for moved in (
        decayed(state, now_ms=T0 + HALF_LIFE_MS),
        decayed(state, now_ms=T0 + 10 * HALF_LIFE_MS),
        merged(state, MoodSuggestion("happy", 1.0), now_ms=T0),
    ):
        assert (moved.character_id, moved.character_name, moved.revision, moved.source) == (
            "alice-id", "Alice", 4, source,
        )
