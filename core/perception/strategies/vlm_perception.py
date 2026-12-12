"""S3 VlmPerceptionStrategy interface and built-in VLM schema/normalization strategies."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Protocol, runtime_checkable

from core.perception.models import PerceptionDigestResult, ReflexDecision
from core.perception.scene_types import (
    SCENE_MOODS,
    SCENE_TYPES,
    VISUAL_CHANGES,
    normalize_scene_mood,
    normalize_scene_type,
    normalize_visual_change,
)
from core.perception.strategies.contracts import VlmDecisionContext, VlmRequestPlan
from core.perception.strategies.registry import StrategyRegistry

IMPORTANCE_LEVELS: tuple[str, ...] = ("none", "low", "notable", "urgent")

DEFAULT_IMPORTANCE_SALIENCE_MAP: dict[str, float] = {
    "none": 0.10,
    "low": 0.45,
    "notable": 0.78,
    "urgent": 0.92,
}


@runtime_checkable
class VlmPerceptionStrategy(Protocol):
    """Control when the VLM runs, its output JSON Schema, and how outputs map to domain models."""

    strategy_id: str

    def plan_request(self, context: VlmDecisionContext) -> VlmRequestPlan: ...

    def normalize_result(
        self,
        raw_payload: Mapping[str, Any],
        *,
        latency_ms: float = 0.0,
        game: str = "",
    ) -> PerceptionDigestResult: ...


def _build_slim_json_schema() -> dict[str, Any]:
    """Build a 5-field strict schema with `digest` first and discrete `importance`."""
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "perception_decision_slim",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {
                    "digest": {"type": "string", "maxLength": 120},
                    "change": {"type": "string", "enum": list(VISUAL_CHANGES)},
                    "scene": {"type": "string", "enum": list(SCENE_TYPES)},
                    "mood": {"type": "string", "enum": list(SCENE_MOODS)},
                    "importance": {"type": "string", "enum": list(IMPORTANCE_LEVELS)},
                },
                "required": ["digest", "change", "scene", "mood", "importance"],
                "additionalProperties": False,
            },
        },
    }


def _build_full_json_schema() -> dict[str, Any]:
    """Build the full 7-field strict schema for larger / cloud VLMs."""
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "perception_decision_full",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {
                    "scene": {"type": "string", "enum": list(SCENE_TYPES)},
                    "mood": {"type": "string", "enum": list(SCENE_MOODS)},
                    "visual_change": {"type": "string", "enum": list(VISUAL_CHANGES)},
                    "digest": {"type": "string", "maxLength": 120},
                    "salience": {"type": "number", "minimum": 0.0, "maximum": 1.0},
                    "player_busy": {"type": "boolean"},
                    "reflex": {
                        "type": "object",
                        "properties": {
                            "sprite_id": {"type": ["integer", "null"]},
                            "bark": {"type": ["string", "null"], "maxLength": 30},
                        },
                        "required": ["sprite_id", "bark"],
                        "additionalProperties": False,
                    },
                },
                "required": [
                    "scene",
                    "mood",
                    "visual_change",
                    "digest",
                    "salience",
                    "player_busy",
                    "reflex",
                ],
                "additionalProperties": False,
            },
        },
    }


def _resolve_salience_from_importance(
    raw_payload: Mapping[str, Any],
    salience_map: Mapping[str, float],
) -> float:
    raw_imp = raw_payload.get("importance")
    if isinstance(raw_imp, str) and raw_imp.strip().casefold() in salience_map:
        return salience_map[raw_imp.strip().casefold()]
    raw_sal = raw_payload.get("salience")
    if raw_sal is not None and not isinstance(raw_sal, bool):
        try:
            return max(0.0, min(1.0, float(raw_sal)))
        except (TypeError, ValueError):
            pass
    return salience_map["none"]


def _normalize_slim_payload(
    raw_payload: Mapping[str, Any],
    salience_map: Mapping[str, float],
    *,
    latency_ms: float,
    game: str,
) -> PerceptionDigestResult:
    digest = str(raw_payload.get("digest") or "").strip()[:160]
    raw_change = raw_payload.get("change", raw_payload.get("visual_change"))
    visual_change = normalize_visual_change(raw_change, has_digest=bool(digest))
    scene = normalize_scene_type(raw_payload.get("scene"))
    mood = normalize_scene_mood(raw_payload.get("mood")) or "unclear"
    raw_imp = str(raw_payload.get("importance") or "").strip().casefold()
    importance = raw_imp if raw_imp in salience_map else ""
    salience = _resolve_salience_from_importance(raw_payload, salience_map)
    return PerceptionDigestResult(
        reflex=ReflexDecision(),
        salience=salience,
        player_busy=(scene == "combat"),
        digest=digest,
        game=game,
        latency_ms=latency_ms,
        scene=scene,
        mood=mood,
        visual_change=visual_change,
        importance=importance,
    )


class Slim2bGgufVlmStrategy:
    """Compact 5-field VLM strategy optimized for 2B GGUF models (`digest` first + discrete importance)."""

    strategy_id = "slim_2b_gguf"

    def __init__(
        self,
        *,
        salience_map: Mapping[str, float] | None = None,
        max_tokens: int = 160,
    ) -> None:
        merged = dict(DEFAULT_IMPORTANCE_SALIENCE_MAP)
        if salience_map:
            for key, value in salience_map.items():
                clean = str(key).strip().casefold()
                if clean in IMPORTANCE_LEVELS:
                    merged[clean] = max(0.0, min(1.0, float(value)))
        self.salience_map = merged
        self.max_tokens = max(64, int(max_tokens))

    def plan_request(self, context: VlmDecisionContext) -> VlmRequestPlan:
        return VlmRequestPlan(
            should_invoke=context.has_frame,
            response_format=_build_slim_json_schema(),
            include_sprite_choices=False,
            include_reflex_instructions=False,
            max_tokens=self.max_tokens,
            reason="slim_2b_schema",
        )

    def normalize_result(
        self,
        raw_payload: Mapping[str, Any],
        *,
        latency_ms: float = 0.0,
        game: str = "",
    ) -> PerceptionDigestResult:
        return _normalize_slim_payload(
            raw_payload,
            self.salience_map,
            latency_ms=latency_ms,
            game=game,
        )


class FullVlmStrategy:
    """Full-schema VLM strategy supporting sprite choices, reflex barks, and continuous salience."""

    strategy_id = "full_vlm"

    def __init__(self, *, max_tokens: int = 192) -> None:
        self.max_tokens = max(64, int(max_tokens))

    def plan_request(self, context: VlmDecisionContext) -> VlmRequestPlan:
        return VlmRequestPlan(
            should_invoke=True,
            response_format=_build_full_json_schema(),
            include_sprite_choices=True,
            include_reflex_instructions=True,
            max_tokens=self.max_tokens,
            reason="full_vlm_schema",
        )

    def normalize_result(
        self,
        raw_payload: Mapping[str, Any],
        *,
        latency_ms: float = 0.0,
        game: str = "",
    ) -> PerceptionDigestResult:
        reflex = ReflexDecision.from_mapping(raw_payload.get("reflex"))
        digest = str(raw_payload.get("digest") or "").strip()[:160]
        raw_change = raw_payload.get("visual_change", raw_payload.get("change"))
        visual_change = normalize_visual_change(raw_change, has_digest=bool(digest))
        scene = normalize_scene_type(raw_payload.get("scene"))
        mood = normalize_scene_mood(raw_payload.get("mood")) or "unclear"
        try:
            salience = max(0.0, min(1.0, float(raw_payload.get("salience", 0.0) or 0.0)))
        except (TypeError, ValueError):
            salience = 0.0
        return PerceptionDigestResult(
            reflex=reflex,
            salience=salience,
            player_busy=bool(raw_payload.get("player_busy", False)),
            digest=digest,
            game=game,
            latency_ms=latency_ms,
            scene=scene,
            mood=mood,
            visual_change=visual_change,
        )


class OnDemandSnapshotVlmStrategy:
    """Skip ambient VLM polling; invoke slim single-frame snapshot only on page change or user query."""

    strategy_id = "on_demand_snapshot"

    def __init__(
        self,
        *,
        salience_map: Mapping[str, float] | None = None,
        max_tokens: int = 160,
    ) -> None:
        self._slim = Slim2bGgufVlmStrategy(salience_map=salience_map, max_tokens=max_tokens)

    def plan_request(self, context: VlmDecisionContext) -> VlmRequestPlan:
        should_invoke = bool(context.has_frame and (context.is_user_query or context.page_changed))
        return VlmRequestPlan(
            should_invoke=should_invoke,
            response_format=_build_slim_json_schema() if should_invoke else None,
            include_sprite_choices=False,
            include_reflex_instructions=False,
            max_tokens=self._slim.max_tokens,
            reason="on_demand_snapshot" if should_invoke else "skip_ambient_vlm",
        )

    def normalize_result(
        self,
        raw_payload: Mapping[str, Any],
        *,
        latency_ms: float = 0.0,
        game: str = "",
    ) -> PerceptionDigestResult:
        return self._slim.normalize_result(raw_payload, latency_ms=latency_ms, game=game)


def register_builtin_vlm_perception_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S3 VlmPerceptionStrategy factories."""
    registry.register("vlm_perception", Slim2bGgufVlmStrategy.strategy_id, Slim2bGgufVlmStrategy)
    registry.register("vlm_perception", FullVlmStrategy.strategy_id, FullVlmStrategy)
    registry.register("vlm_perception", OnDemandSnapshotVlmStrategy.strategy_id, OnDemandSnapshotVlmStrategy)


__all__ = [
    "DEFAULT_IMPORTANCE_SALIENCE_MAP",
    "FullVlmStrategy",
    "IMPORTANCE_LEVELS",
    "OnDemandSnapshotVlmStrategy",
    "Slim2bGgufVlmStrategy",
    "VlmPerceptionStrategy",
    "register_builtin_vlm_perception_strategies",
]
