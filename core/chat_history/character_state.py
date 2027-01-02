"""A character's mood and activity: pure data and the rules that move them.

The stage director may suggest a mood for a line; the program decides what the character's state
becomes. Strong feelings fade with time (:func:`decayed`) and one line can only move the state a
little (:func:`merged`), so a single remark never flips a character from sulking to elated. The
character's settings are never touched: this is how the character feels now, not who they are.

A state belongs to a character by its stable id (``Character.id``), never by its name: a renamed
character keeps its mood and a new character that takes an old name starts calm. What the state
remembers of why it changed is a reference to the confirmed performance (:class:`MoodSource`),
not a copy of it; the outfit is not part of it (the outfit controller owns that).
"""

from __future__ import annotations

from dataclasses import dataclass, replace
import math
from typing import Any

CALM = "calm"
MOODS: tuple[str, ...] = (CALM, "happy", "shy", "sulky", "sad", "angry", "excited", "tired")
"""The moods a character can be in; fixed ASCII values, the same in every UI language."""

HALF_LIFE_MS = 30 * 60 * 1000
"""Intensity halves every half hour of wall-clock time."""
CALM_BELOW = 0.15
"""Below this intensity a mood is gone and the character is calm again."""
MAX_STEP = 0.35
"""The most one suggestion may move the intensity."""
DEFAULT_SUGGESTED_INTENSITY = 0.5
"""Intensity of a suggestion that names a mood but no usable strength."""


@dataclass(frozen=True, slots=True)
class MoodSource:
    """The said segment a mood change came from: its turn, dialog item and segment index.

    ``history_turn_id`` is the durable turn id (``_chatTurnId``); the dialog id is rebuilt the same
    from saved history, so the reference outlives a restart. Empty when nothing changed the mood.
    """

    history_turn_id: str = ""
    dialog_id: str = ""
    segment_index: int = -1


NO_SOURCE = MoodSource()


@dataclass(frozen=True, slots=True)
class CharacterState:
    """How one character feels right now; ``intensity`` runs from 0 (barely) to 1 (strongly).

    ``character_id`` is the stable key; ``character_name`` is only the name it was last shown
    under. ``revision`` numbers the writes of a session's states (0: never written).
    """

    character_id: str
    character_name: str = ""
    mood: str = CALM
    intensity: float = 0.0
    activity: str = ""
    updated_at_ms: int = 0
    revision: int = 0
    source: MoodSource = NO_SOURCE

    @property
    def is_calm(self) -> bool:
        return self.mood == CALM or self.intensity < CALM_BELOW


@dataclass(frozen=True, slots=True)
class MoodSuggestion:
    """A mood the director read in a line: a known mood and an intensity within 0..1."""

    mood: str
    intensity: float


def _clamp(value: float) -> float:
    return min(1.0, max(0.0, value))


def mood_suggestion(mood: Any, intensity: Any = None) -> MoodSuggestion | None:
    """Validate a raw ``(mood, intensity)`` answer; ``None`` for an empty or unknown mood.

    The intensity is clamped to 0..1; a missing or non-numeric one counts as
    :data:`DEFAULT_SUGGESTED_INTENSITY`.
    """
    if not isinstance(mood, str):
        return None
    key = mood.strip().lower()
    if key not in MOODS:
        return None
    if isinstance(intensity, bool) or not isinstance(intensity, (int, float, str)):
        strength = DEFAULT_SUGGESTED_INTENSITY
    else:
        try:
            strength = float(intensity)
        except ValueError:
            strength = DEFAULT_SUGGESTED_INTENSITY
        if not math.isfinite(strength):
            strength = DEFAULT_SUGGESTED_INTENSITY
    return MoodSuggestion(mood=key, intensity=_clamp(strength))


def _calm(state: CharacterState, now_ms: int) -> CharacterState:
    return replace(state, mood=CALM, intensity=0.0, updated_at_ms=now_ms)


def decayed(state: CharacterState, *, now_ms: int, half_life_ms: int = HALF_LIFE_MS) -> CharacterState:
    """``state`` as it is at ``now_ms``: the intensity halves every ``half_life_ms``.

    Below :data:`CALM_BELOW` the mood returns to calm. A state with no timestamp, or one from the
    future (a clock that moved back), does not fade.
    """
    if state.mood not in MOODS or state.is_calm:
        return _calm(state, max(now_ms, state.updated_at_ms))
    elapsed = now_ms - state.updated_at_ms
    if state.updated_at_ms <= 0 or elapsed <= 0 or half_life_ms <= 0:
        return state
    intensity = _clamp(state.intensity) * 0.5 ** (elapsed / half_life_ms)
    if intensity < CALM_BELOW:
        return _calm(state, now_ms)
    return replace(state, intensity=intensity, updated_at_ms=now_ms)


def merged(current: CharacterState, suggestion: MoodSuggestion, *, now_ms: int) -> CharacterState:
    """Fold the director's suggestion into ``current``, moving at most :data:`MAX_STEP`.

    - the same mood moves its intensity toward the suggested one;
    - ``calm`` lets the current mood fade by one step;
    - a different mood first wears the current one down; it takes over only once the current
      one is no stronger than one step, and then starts at most one step strong.

    The activity is kept; only the mood changes here.
    """
    base = current if current.mood in MOODS and not current.is_calm else _calm(current, current.updated_at_ms)
    target = _clamp(suggestion.intensity)
    if suggestion.mood == CALM:
        intensity, mood = base.intensity - MAX_STEP, base.mood
    elif base.mood == CALM:
        intensity, mood = min(target, MAX_STEP), suggestion.mood
    elif suggestion.mood == base.mood:
        intensity, mood = base.intensity + max(-MAX_STEP, min(MAX_STEP, target - base.intensity)), base.mood
    elif base.intensity <= MAX_STEP:
        intensity, mood = min(target, MAX_STEP), suggestion.mood
    else:
        intensity, mood = base.intensity - MAX_STEP, base.mood
    result = replace(base, mood=mood, intensity=_clamp(intensity), updated_at_ms=now_ms)
    return _calm(result, now_ms) if result.is_calm else result


__all__ = [
    "CALM",
    "CALM_BELOW",
    "CharacterState",
    "DEFAULT_SUGGESTED_INTENSITY",
    "HALF_LIFE_MS",
    "MAX_STEP",
    "MOODS",
    "MoodSource",
    "MoodSuggestion",
    "NO_SOURCE",
    "decayed",
    "merged",
    "mood_suggestion",
]
