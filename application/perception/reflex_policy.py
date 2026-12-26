"""Fast-path reflex policy: sprite rotation, cooldowns, mood gating, and repeated lines."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping
from dataclasses import replace
from difflib import SequenceMatcher

from application.perception.expressions import canonical_expression
from core.perception.cache import is_ambient_reaction_bark
from core.perception.models import PerceptionConfig, PerceptionDigestResult, ReflexDecision

_LEADING_INTERJECTIONS = "哇咦诶哎欸啊哦嗯唔"


def comparison_text(value: str) -> str:
    return "".join(char.casefold() for char in str(value or "") if char.isalnum())


def similar_bark(left: str, right: str) -> bool:
    if left == right:
        return True
    left_body = left.lstrip(_LEADING_INTERJECTIONS)
    right_body = right.lstrip(_LEADING_INTERJECTIONS)
    return (
        min(len(left_body), len(right_body)) >= 6
        and SequenceMatcher(None, left_body, right_body).ratio() >= 0.82
    )


class ReflexPolicy:
    """Stateful cooldown, deduplication and sprite-rotation policy.

    A bubble always holds a line the character came up with; without one nothing is shown.
    """

    def __init__(self) -> None:
        self.last_bark_monotonic: float = 0.0
        self.recent_barks: deque[tuple[float, str, str]] = deque(maxlen=8)
        self.last_sprite: tuple[str, int] | None = None
        self.last_sprite_monotonic: float = 0.0
        self.last_expression_sprite: dict[tuple[str, str], int] = {}

    def reset(self) -> None:
        self.recent_barks.clear()
        self.last_bark_monotonic = 0.0
        self.last_sprite = None
        self.last_sprite_monotonic = 0.0
        self.last_expression_sprite.clear()

    def recent_spoken_barks(
        self,
        character_name: str,
        *,
        now: float,
        max_age_sec: float = 35.0,
        limit: int = 2,
    ) -> list[str]:
        """Return recent barks so the prompt can ask for different phrasing."""
        items = [
            text
            for shown_at, speaker, text in self.recent_barks
            if speaker == character_name and (now - shown_at) < max_age_sec
        ]
        return items[-max(1, int(limit)) :]

    def is_bark_cooldown_open(self, *, now: float, cooldown_sec: float) -> bool:
        return self.last_bark_monotonic == 0.0 or (now - self.last_bark_monotonic) >= cooldown_sec

    def refine_for_context(
        self,
        result: PerceptionDigestResult,
        *,
        live_screen: bool,
        screen_text: str,
    ) -> ReflexDecision:
        """Drop a bark that echoes a subtitle or guesses at an `unclear` picture."""
        reflex = result.reflex

        if live_screen and reflex.bark:
            spoken = comparison_text(reflex.bark)
            subtitle_lines = [*screen_text.splitlines(), *result.ocr_text.splitlines()]
            if len(spoken) >= 4 and any(spoken == comparison_text(line) for line in subtitle_lines):
                reflex = replace(reflex, bark="")

        if result.mood == "unclear" and reflex.bark:
            reflex = replace(reflex, bark="")

        return reflex

    def select_emission(
        self,
        reflex: ReflexDecision,
        *,
        character_name: str,
        expressions: Mapping[str, tuple[int, ...]],
        sprite_count: int,
        config: PerceptionConfig,
        sprite_choices: Mapping[int, str] | None = None,
        allowed_indices: set[int] | frozenset[int] | None = None,
        now: float,
        reflex_cooldown_sec: float | None = None,
    ) -> ReflexDecision | None:
        """Resolve final `(sprite, bark)` under cooldown and similarity deduplication."""
        expression = canonical_expression(reflex.expression)
        candidates = expressions.get(expression, ())
        if allowed_indices is not None and candidates:
            candidates = tuple(idx for idx in candidates if idx in allowed_indices)
        sprite_idx = reflex.sprite
        if reflex.sprite_id is not None:
            candidates = ()
            sprite_idx = (
                reflex.sprite_id - 1
                if sprite_choices and reflex.sprite_id in sprite_choices
                else None
            )

        expression_key = (character_name, expression)
        if candidates:
            last = self.last_expression_sprite.get(expression_key)
            start = (candidates.index(last) + 1) % len(candidates) if last in candidates else 0
            ordered = (*candidates[start:], *candidates[:start])
            sprite_idx = next(
                (index for index in ordered if self.last_sprite != (character_name, index)),
                ordered[0],
            )
        if sprite_idx is not None and not 0 <= sprite_idx < sprite_count:
            sprite_idx = None
        if (
            allowed_indices is not None
            and sprite_idx is not None
            and sprite_idx not in allowed_indices
        ):
            sprite_idx = None

        if self.last_sprite == (character_name, sprite_idx) and (now - self.last_sprite_monotonic) < 4.0:
            sprite_idx = None

        bark = reflex.bark.strip()
        if is_ambient_reaction_bark(bark) or self._is_repeated_bark(bark, character_name):
            return None
        required_cd = config.reflex_cooldown_sec if reflex_cooldown_sec is None else reflex_cooldown_sec
        if not self.is_bark_cooldown_open(now=now, cooldown_sec=required_cd):
            return None

        self.last_bark_monotonic = now
        self.recent_barks.append((now, character_name, bark))
        if sprite_idx is not None:
            self.last_sprite = (character_name, sprite_idx)
            self.last_sprite_monotonic = now
            if candidates:
                self.last_expression_sprite[expression_key] = sprite_idx

        return replace(reflex, sprite=sprite_idx, bark=bark)

    def _is_repeated_bark(self, bark: str, character_name: str) -> bool:
        key = comparison_text(bark)
        return any(
            speaker == character_name and similar_bark(key, comparison_text(text))
            for _shown_at, speaker, text in self.recent_barks
        )
