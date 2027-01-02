"""S6 ProactiveStrategy interface, built-in proactive gating strategies, and composite."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Protocol, runtime_checkable

from core.perception.models import URGENT_SCREEN_SALIENCE
from core.perception.strategies.contracts import (
    ProactiveCandidate,
    ProactiveContext,
    ProactiveDecision,
)
from core.perception.strategies.registry import StrategyRegistry

TURN_GRACE_SEC = 3.0


@runtime_checkable
class ProactiveStrategy(Protocol):
    """Decide whether and how (`none` / `bubble_only` / `speak`) to proactively respond."""

    strategy_id: str

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision: ...

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool: ...


def _fresh_candidates(
    candidates: Iterable[ProactiveCandidate],
    *,
    now: float,
    ttl_sec: float,
) -> list[ProactiveCandidate]:
    out: list[ProactiveCandidate] = []
    for item in candidates:
        age = now - item.created_at
        if 0.0 <= age <= ttl_sec:
            out.append(item)
    return out


def _pick_recency_weighted(
    candidates: Iterable[ProactiveCandidate],
    *,
    now: float,
    ttl_sec: float,
) -> ProactiveCandidate | None:
    safe_ttl = max(0.5, ttl_sec)
    best: ProactiveCandidate | None = None
    best_score = -1.0
    for item in candidates:
        age = max(0.0, now - item.created_at)
        recency_weight = max(0.25, 1.0 - 0.5 * (age / safe_ttl))
        score = item.salience * recency_weight
        if score > best_score or (
            score == best_score and best is not None and item.created_at > best.created_at
        ):
            best = item
            best_score = score
    return best


def _cooldown_or_grace_blocked(
    context: ProactiveContext,
    *,
    cooldown_sec: float,
) -> str | None:
    if (
        context.seconds_since_last_proactive is not None
        and context.seconds_since_last_proactive < cooldown_sec
    ):
        return "proactive_cooldown"
    if context.seconds_since_last_turn is not None and context.seconds_since_last_turn < TURN_GRACE_SEC:
        return "recent_turn_grace"
    return None


class StrictFreshnessDropStrategy:
    """Enforce a tight TTL so stale observations are dropped instead of speaking late."""

    strategy_id = "strict_freshness_drop"

    def __init__(
        self,
        *,
        ttl_sec: float = 7.0,
        allow_without_audio: bool = False,
        salience_delta: float = 0.0,
        cooldown_mult: float = 1.0,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.allow_without_audio = bool(allow_without_audio)
        self.salience_delta = float(salience_delta)
        self.cooldown_mult = max(0.2, float(cooldown_mult))

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        fresh = _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
        if not fresh:
            return ProactiveDecision("none", "stale_or_empty", ttl_sec=self.ttl_sec)

        best = _pick_recency_weighted(fresh, now=context.now, ttl_sec=self.ttl_sec)
        assert best is not None
        threshold = max(0.1, min(1.0, context.base_salience_threshold + self.salience_delta))
        urgent = best.salience >= URGENT_SCREEN_SALIENCE

        if context.player_busy and not urgent:
            return ProactiveDecision("none", "player_busy", effective_threshold=threshold, ttl_sec=self.ttl_sec)

        if context.screen_audio == "playing" and not urgent:
            return ProactiveDecision("none", "waiting_for_audio_gap", effective_threshold=threshold, ttl_sec=self.ttl_sec)
        if context.screen_audio == "unavailable" and not self.allow_without_audio and not urgent:
            return ProactiveDecision("none", "waiting_for_audio_gap", effective_threshold=threshold, ttl_sec=self.ttl_sec)
        if context.screen_audio != "stopped" and best.salience < threshold:
            return ProactiveDecision("none", "below_salience_threshold", effective_threshold=threshold, ttl_sec=self.ttl_sec)

        if block := _cooldown_or_grace_blocked(
            context, cooldown_sec=context.base_cooldown_sec * self.cooldown_mult
        ):
            return ProactiveDecision("none", block, effective_threshold=threshold, ttl_sec=self.ttl_sec)

        reason = "playback_stopped" if context.screen_audio == "stopped" else "strict_fresh_speak"
        return ProactiveDecision(
            "speak",
            reason,
            candidate=best,
            effective_threshold=threshold,
            ttl_sec=self.ttl_sec,
        )


class LiveBubblePauseSpeakStrategy:
    """Show silent short bubbles during continuous audio; speak aloud on quiet or pause."""

    strategy_id = "live_bubble_pause_speak"

    def __init__(
        self,
        *,
        ttl_sec: float = 8.0,
        bubble_threshold: float = 0.45,
        speak_salience_delta: float = -0.05,
        cooldown_mult: float = 1.0,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.bubble_threshold = max(0.1, min(1.0, float(bubble_threshold)))
        self.speak_salience_delta = float(speak_salience_delta)
        self.cooldown_mult = max(0.2, float(cooldown_mult))

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        fresh = _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
        if not fresh:
            return ProactiveDecision("none", "stale_or_empty", ttl_sec=self.ttl_sec)

        best = _pick_recency_weighted(fresh, now=context.now, ttl_sec=self.ttl_sec)
        assert best is not None
        speak_threshold = max(0.1, min(1.0, context.base_salience_threshold + self.speak_salience_delta))

        if context.player_busy and best.salience < URGENT_SCREEN_SALIENCE:
            return ProactiveDecision("none", "player_busy", effective_threshold=speak_threshold, ttl_sec=self.ttl_sec)

        if context.screen_audio == "playing" and best.salience < URGENT_SCREEN_SALIENCE:
            if best.salience >= self.bubble_threshold:
                return ProactiveDecision(
                    "bubble_only",
                    "live_playing_bubble",
                    candidate=best,
                    effective_threshold=self.bubble_threshold,
                    ttl_sec=self.ttl_sec,
                )
            return ProactiveDecision("none", "below_bubble_threshold", effective_threshold=self.bubble_threshold, ttl_sec=self.ttl_sec)

        if context.screen_audio != "stopped" and best.salience < speak_threshold:
            return ProactiveDecision("none", "below_salience_threshold", effective_threshold=speak_threshold, ttl_sec=self.ttl_sec)

        if block := _cooldown_or_grace_blocked(
            context, cooldown_sec=context.base_cooldown_sec * self.cooldown_mult
        ):
            return ProactiveDecision("none", block, effective_threshold=speak_threshold, ttl_sec=self.ttl_sec)

        return ProactiveDecision(
            "speak",
            "pause_or_quiet_speak",
            candidate=best,
            effective_threshold=speak_threshold,
            ttl_sec=self.ttl_sec,
        )


class KnowledgePointPauseStrategy:
    """Speak on completed knowledge talking-points when audio pauses, quiets, or changes topic."""

    strategy_id = "knowledge_point_pause"

    def __init__(
        self,
        *,
        ttl_sec: float = 10.0,
        salience_delta: float = -0.15,
        allow_without_audio: bool = True,
        cooldown_mult: float = 1.1,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.salience_delta = float(salience_delta)
        self.allow_without_audio = bool(allow_without_audio)
        self.cooldown_mult = max(0.2, float(cooldown_mult))

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        fresh = _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
        if not fresh:
            return ProactiveDecision("none", "stale_or_empty", ttl_sec=self.ttl_sec)

        topic_pauses = [item for item in fresh if item.is_topic_pause]
        pool = topic_pauses or fresh
        best = _pick_recency_weighted(pool, now=context.now, ttl_sec=self.ttl_sec)
        assert best is not None

        threshold = max(0.1, min(1.0, context.base_salience_threshold + self.salience_delta))
        if context.player_busy and best.salience < URGENT_SCREEN_SALIENCE:
            return ProactiveDecision("none", "player_busy", effective_threshold=threshold, ttl_sec=self.ttl_sec)
        if context.screen_audio == "playing" and not best.is_topic_pause:
            return ProactiveDecision(
                "bubble_only" if best.salience >= 0.45 else "none",
                "lecture_playing",
                candidate=best if best.salience >= 0.45 else None,
                effective_threshold=threshold,
                ttl_sec=self.ttl_sec,
            )
        if context.screen_audio == "unavailable" and not self.allow_without_audio and not best.is_topic_pause:
            return ProactiveDecision("none", "waiting_for_audio_gap", effective_threshold=threshold, ttl_sec=self.ttl_sec)
        if not best.is_topic_pause and context.screen_audio != "stopped" and best.salience < threshold:
            return ProactiveDecision("none", "below_salience_threshold", effective_threshold=threshold, ttl_sec=self.ttl_sec)
        if block := _cooldown_or_grace_blocked(
            context, cooldown_sec=context.base_cooldown_sec * self.cooldown_mult
        ):
            return ProactiveDecision("none", block, effective_threshold=threshold, ttl_sec=self.ttl_sec)

        return ProactiveDecision(
            "speak",
            "knowledge_point_pause",
            candidate=best,
            effective_threshold=threshold,
            ttl_sec=self.ttl_sec,
        )


class HighlightImmediateStrategy:
    """Fast-lane proactive trigger for user-highlighted text, bypassing screen audio gating."""

    strategy_id = "highlight_immediate"

    def __init__(
        self,
        *,
        ttl_sec: float = 15.0,
        min_salience: float = 0.60,
        cooldown_sec: float = 5.0,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.min_salience = max(0.1, min(1.0, float(min_salience)))
        self.cooldown_sec = max(1.0, float(cooldown_sec))

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return candidate.is_highlight and 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        highlights = [
            item
            for item in _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
            if item.is_highlight and item.salience >= self.min_salience
        ]
        if not highlights:
            return ProactiveDecision("none", "no_fresh_highlight", effective_threshold=self.min_salience, ttl_sec=self.ttl_sec)
        if (
            context.seconds_since_last_proactive is not None
            and context.seconds_since_last_proactive < self.cooldown_sec
        ):
            return ProactiveDecision("none", "highlight_cooldown", effective_threshold=self.min_salience, ttl_sec=self.ttl_sec)

        best = _pick_recency_weighted(highlights, now=context.now, ttl_sec=self.ttl_sec)
        return ProactiveDecision(
            "speak",
            "highlight_focus",
            candidate=best,
            effective_threshold=self.min_salience,
            ttl_sec=self.ttl_sec,
        )


class CombatBreatherStrategy:
    """Stay quiet during high-APM combat except urgent alerts; speak during post-combat breathers."""

    strategy_id = "combat_breather"

    def __init__(
        self,
        *,
        ttl_sec: float = 10.0,
        urgent_threshold: float = URGENT_SCREEN_SALIENCE,
        breather_salience_delta: float = -0.18,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.urgent_threshold = max(0.5, min(1.0, float(urgent_threshold)))
        self.breather_salience_delta = float(breather_salience_delta)

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        fresh = _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
        if not fresh:
            return ProactiveDecision("none", "stale_or_empty", ttl_sec=self.ttl_sec)
        best = _pick_recency_weighted(fresh, now=context.now, ttl_sec=self.ttl_sec)
        assert best is not None

        if context.player_busy:
            if best.salience < self.urgent_threshold:
                return ProactiveDecision("none", "player_busy", effective_threshold=self.urgent_threshold, ttl_sec=self.ttl_sec)
            return ProactiveDecision(
                "speak",
                "urgent_combat_alert",
                candidate=best,
                effective_threshold=self.urgent_threshold,
                ttl_sec=self.ttl_sec,
            )

        if context.post_combat_breather:
            threshold = max(0.1, min(1.0, context.base_salience_threshold + self.breather_salience_delta))
            if best.salience < threshold:
                return ProactiveDecision("none", "below_salience_threshold", effective_threshold=threshold, ttl_sec=self.ttl_sec)
            if block := _cooldown_or_grace_blocked(context, cooldown_sec=context.base_cooldown_sec * 0.7):
                return ProactiveDecision("none", block, effective_threshold=threshold, ttl_sec=self.ttl_sec)
            return ProactiveDecision(
                "speak",
                "post_combat_breather",
                candidate=best,
                effective_threshold=threshold,
                ttl_sec=self.ttl_sec,
            )

        return ProactiveDecision("none", "not_in_combat_state", ttl_sec=self.ttl_sec)


class CompositeProactiveStrategy:
    """Evaluate ordered proactive strategies (`speak` > `bubble_only` > `none`)."""

    strategy_id = "composite"

    def __init__(self, strategies: Iterable[ProactiveStrategy]) -> None:
        self.strategies: tuple[ProactiveStrategy, ...] = tuple(strategies)

    @property
    def max_ttl_sec(self) -> float:
        return max((float(getattr(s, "ttl_sec", 0.0) or 0.0) for s in self.strategies), default=0.0)

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        if not self.strategies:
            return False
        if candidate.is_highlight:
            return any(s.is_still_fresh(candidate, now) for s in self.strategies)
        return any(
            not isinstance(s, HighlightImmediateStrategy) and s.is_still_fresh(candidate, now)
            for s in self.strategies
        )

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        bubble_verdict: ProactiveDecision | None = None
        last_none = ProactiveDecision("none", "no_proactive_strategies")
        for strategy in self.strategies:
            verdict = strategy.evaluate(context)
            if verdict.action == "speak":
                return verdict
            if verdict.action == "bubble_only" and bubble_verdict is None:
                bubble_verdict = verdict
            elif verdict.action == "none":
                last_none = verdict
        return bubble_verdict if bubble_verdict is not None else last_none


class CameraPresenceCheckinStrategy:
    """Gentle check-in for quiet live video calls even on low-salience observations."""

    strategy_id = "camera_presence_checkin"

    def __init__(
        self,
        *,
        ttl_sec: float = 18.0,
        min_salience: float = 0.35,
        min_silence_sec: float = 6.0,
        cooldown_mult: float = 1.0,
    ) -> None:
        self.ttl_sec = max(1.0, float(ttl_sec))
        self.min_salience = max(0.05, min(1.0, float(min_salience)))
        self.min_silence_sec = max(0.0, float(min_silence_sec))
        self.cooldown_mult = max(0.2, float(cooldown_mult))

    def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
        age = now - candidate.created_at
        return 0.0 <= age <= self.ttl_sec

    def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
        if context.chat_busy:
            return ProactiveDecision("none", "chat_busy", ttl_sec=self.ttl_sec)
        fresh = _fresh_candidates(context.candidates, now=context.now, ttl_sec=self.ttl_sec)
        if not fresh:
            return ProactiveDecision(
                "none", "stale_or_empty", effective_threshold=self.min_salience, ttl_sec=self.ttl_sec
            )
        best = _pick_recency_weighted(fresh, now=context.now, ttl_sec=self.ttl_sec)
        assert best is not None
        if best.salience < self.min_salience:
            return ProactiveDecision(
                "none",
                "below_salience_threshold",
                effective_threshold=self.min_salience,
                ttl_sec=self.ttl_sec,
            )
        if (
            context.seconds_since_last_turn is not None
            and context.seconds_since_last_turn < self.min_silence_sec
        ):
            return ProactiveDecision(
                "none",
                "camera_checkin_silence_wait",
                effective_threshold=self.min_salience,
                ttl_sec=self.ttl_sec,
            )
        if block := _cooldown_or_grace_blocked(
            context, cooldown_sec=context.base_cooldown_sec * self.cooldown_mult
        ):
            return ProactiveDecision(
                "none", block, effective_threshold=self.min_salience, ttl_sec=self.ttl_sec
            )
        return ProactiveDecision(
            "speak",
            "camera_presence_checkin",
            candidate=best,
            effective_threshold=self.min_salience,
            ttl_sec=self.ttl_sec,
        )


def register_builtin_proactive_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S6 ProactiveStrategy factories."""
    registry.register("proactive", StrictFreshnessDropStrategy.strategy_id, StrictFreshnessDropStrategy)
    registry.register("proactive", LiveBubblePauseSpeakStrategy.strategy_id, LiveBubblePauseSpeakStrategy)
    registry.register("proactive", KnowledgePointPauseStrategy.strategy_id, KnowledgePointPauseStrategy)
    registry.register("proactive", HighlightImmediateStrategy.strategy_id, HighlightImmediateStrategy)
    registry.register("proactive", CombatBreatherStrategy.strategy_id, CombatBreatherStrategy)
    registry.register("proactive", CameraPresenceCheckinStrategy.strategy_id, CameraPresenceCheckinStrategy)


__all__ = [
    "CameraPresenceCheckinStrategy",
    "CombatBreatherStrategy",
    "CompositeProactiveStrategy",
    "HighlightImmediateStrategy",
    "KnowledgePointPauseStrategy",
    "LiveBubblePauseSpeakStrategy",
    "ProactiveStrategy",
    "StrictFreshnessDropStrategy",
    "register_builtin_proactive_strategies",
]
