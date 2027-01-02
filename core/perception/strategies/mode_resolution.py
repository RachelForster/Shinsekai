"""S1 ModeResolutionStrategy interface and built-in routing implementations."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol, runtime_checkable

from core.perception.strategies.contracts import (
    ModeResolutionContext,
    ModeResolutionResult,
    SceneProfileSpec,
)
from core.perception.strategies.registry import StrategyRegistry


@runtime_checkable
class ModeResolutionStrategy(Protocol):
    """Select the active `SceneProfileSpec.scene_id` from pin/signal/cloud inputs."""

    strategy_id: str

    def resolve(
        self,
        context: ModeResolutionContext,
        profiles: Sequence[SceneProfileSpec],
    ) -> ModeResolutionResult: ...


def _find_profile(
    raw_id: str | None,
    profiles: Sequence[SceneProfileSpec],
) -> SceneProfileSpec | None:
    clean = str(raw_id or "").strip().casefold()
    if not clean:
        return None
    for profile in profiles:
        if profile.scene_id.casefold() == clean:
            return profile
        if any(alias.casefold() == clean for alias in profile.aliases):
            return profile
    return None


def _default_profile(
    context: ModeResolutionContext,
    profiles: Sequence[SceneProfileSpec],
) -> str:
    explicit = _find_profile(context.default_scene, profiles)
    if explicit is not None:
        return explicit.scene_id
    for profile in sorted(profiles, key=lambda p: (-p.priority, p.scene_id)):
        if profile.match_rules.default_fallback:
            return profile.scene_id
    return profiles[0].scene_id if profiles else context.default_scene


def _match_heuristic_profile(
    context: ModeResolutionContext,
    profiles: Sequence[SceneProfileSpec],
) -> tuple[SceneProfileSpec | None, str]:
    ordered = sorted(profiles, key=lambda p: (-p.priority, p.scene_id))
    for profile in ordered:
        if profile.match_rules.default_fallback:
            continue
        if profile.match_rules.matches(context.signals):
            return profile, "match_rules"
    for profile in ordered:
        if profile.match_rules.default_fallback:
            return profile, "default_fallback"
    return None, "no_profiles"


def _apply_hysteresis(
    candidate: SceneProfileSpec | None,
    *,
    context: ModeResolutionContext,
    profiles: Sequence[SceneProfileSpec],
    hysteresis_sec: float,
    source: str,
    reason: str,
) -> ModeResolutionResult:
    fallback_id = _default_profile(context, profiles)
    target_id = candidate.scene_id if candidate is not None else fallback_id
    current_profile = _find_profile(context.current_scene, profiles)
    modal_exit = (
        current_profile is not None
        and not current_profile.selectable
        and not current_profile.match_rules.matches(context.signals)
    )
    if (
        current_profile is not None
        and not modal_exit
        and target_id != current_profile.scene_id
        and hysteresis_sec > 0.0
        and context.current_scene_since > 0.0
        and (context.now - context.current_scene_since) < hysteresis_sec
        and (candidate is None or candidate.priority < 90)
    ):
        return ModeResolutionResult(
            scene_id=current_profile.scene_id,
            source=source,
            reason="hysteresis_hold",
            switched=False,
        )
    return ModeResolutionResult(
        scene_id=target_id,
        source=source,
        reason=reason,
        switched=bool(context.current_scene and target_id != context.current_scene)
        or not context.current_scene,
    )


class ManualPinnedModeStrategy:
    """Honor an explicitly pinned scene ID/alias, falling back cleanly if unset."""

    strategy_id = "manual_pinned"

    def resolve(
        self,
        context: ModeResolutionContext,
        profiles: Sequence[SceneProfileSpec],
    ) -> ModeResolutionResult:
        pinned = _find_profile(context.pinned_scene, profiles)
        if pinned is not None:
            return ModeResolutionResult(
                scene_id=pinned.scene_id,
                source="manual",
                reason="pinned_scene",
                switched=pinned.scene_id != context.current_scene,
            )
        current = _find_profile(context.current_scene, profiles)
        target_id = current.scene_id if current is not None else _default_profile(context, profiles)
        return ModeResolutionResult(
            scene_id=target_id,
            source="default",
            reason="no_pin_fallback",
            switched=target_id != context.current_scene,
        )


class AutoSignalHeuristicStrategy:
    """Evaluate declarative `SceneMatchRules` across loaded YAML profiles with hysteresis."""

    strategy_id = "auto_signal_heuristic"

    def __init__(self, *, hysteresis_sec: float = 8.0) -> None:
        self.hysteresis_sec = max(0.0, float(hysteresis_sec))

    def resolve(
        self,
        context: ModeResolutionContext,
        profiles: Sequence[SceneProfileSpec],
    ) -> ModeResolutionResult:
        matched, reason = _match_heuristic_profile(context, profiles)
        return _apply_hysteresis(
            matched,
            context=context,
            profiles=profiles,
            hysteresis_sec=self.hysteresis_sec,
            source="heuristic",
            reason=reason,
        )


class HybridCloudGuidedStrategy:
    """Resolve scene by priority: manual pin -> high-priority live rules -> cloud guidance -> heuristic."""

    strategy_id = "hybrid_cloud_guided"

    def __init__(
        self,
        *,
        hysteresis_sec: float = 8.0,
        high_priority_cutoff: int = 70,
    ) -> None:
        self.hysteresis_sec = max(0.0, float(hysteresis_sec))
        self.high_priority_cutoff = int(high_priority_cutoff)

    def resolve(
        self,
        context: ModeResolutionContext,
        profiles: Sequence[SceneProfileSpec],
    ) -> ModeResolutionResult:
        pinned = _find_profile(context.pinned_scene, profiles)
        if pinned is not None:
            return ModeResolutionResult(
                scene_id=pinned.scene_id,
                source="manual",
                reason="pinned_scene",
                switched=pinned.scene_id != context.current_scene,
            )

        matched, reason = _match_heuristic_profile(context, profiles)
        if (
            matched is not None
            and not matched.match_rules.default_fallback
            and matched.priority >= self.high_priority_cutoff
        ):
            return _apply_hysteresis(
                matched,
                context=context,
                profiles=profiles,
                hysteresis_sec=self.hysteresis_sec,
                source="heuristic",
                reason=reason,
            )

        cloud_raw = str(context.signals.cloud_scene or "").strip()
        if cloud_raw and cloud_raw.casefold() != "auto":
            cloud_profile = _find_profile(cloud_raw, profiles)
            if cloud_profile is not None:
                return _apply_hysteresis(
                    cloud_profile,
                    context=context,
                    profiles=profiles,
                    hysteresis_sec=self.hysteresis_sec,
                    source="cloud_guidance",
                    reason="cloud_scene",
                )

        return _apply_hysteresis(
            matched,
            context=context,
            profiles=profiles,
            hysteresis_sec=self.hysteresis_sec,
            source="heuristic",
            reason=reason,
        )


def register_builtin_mode_resolution_strategies(registry: StrategyRegistry) -> None:
    """Register all built-in S1 ModeResolutionStrategy factories."""
    registry.register("mode_resolution", ManualPinnedModeStrategy.strategy_id, ManualPinnedModeStrategy)
    registry.register("mode_resolution", AutoSignalHeuristicStrategy.strategy_id, AutoSignalHeuristicStrategy)
    registry.register("mode_resolution", HybridCloudGuidedStrategy.strategy_id, HybridCloudGuidedStrategy)


__all__ = [
    "AutoSignalHeuristicStrategy",
    "HybridCloudGuidedStrategy",
    "ManualPinnedModeStrategy",
    "ModeResolutionStrategy",
    "register_builtin_mode_resolution_strategies",
]
