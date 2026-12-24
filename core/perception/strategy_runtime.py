"""Thread-safe runtime orchestrator resolving YAML SceneProfile bundles (S1–S7)."""

from __future__ import annotations

from collections.abc import Callable
import threading
import time
from typing import Any

from core.perception.pacing import SceneActivitySignals
from core.perception.strategies import (
    ManualPinnedModeStrategy,
    ModeResolutionContext,
    ModeResolutionResult,
    ResolvedStrategyBundle,
    SceneProfileRegistry,
    SceneProfileSpec,
    create_default_scene_registry,
)

_UNPIN_TOKENS: frozenset[str] = frozenset({"", "auto", "none", "null"})


def serialize_scene_profile(profile: SceneProfileSpec) -> dict[str, Any]:
    """Project a `SceneProfileSpec` into a JSON-safe status/API dictionary."""
    return {
        "sceneId": profile.scene_id,
        "titleKey": profile.title_key,
        "descriptionKey": profile.description_key,
        "deliveryHintKey": profile.delivery_hint_key,
        "priority": profile.priority,
        "aliases": list(profile.aliases),
        "selectable": profile.selectable,
        "strategies": {
            "modeResolution": profile.mode_resolution.strategy_id,
            "ingestion": profile.ingestion.strategy_id,
            "vlmPerception": profile.vlm_perception.strategy_id,
            "memory": profile.memory.strategy_id,
            "freshness": profile.freshness.strategy_id,
            "proactive": [binding.strategy_id for binding in profile.proactive],
            "contextRender": profile.context_render.strategy_id,
        },
    }


def _pick_default_scene_id(registry: SceneProfileRegistry, preferred: str) -> str:
    resolved = registry.normalize_scene_id(preferred)
    if resolved:
        return resolved
    profiles = registry.list_profiles()
    for profile in profiles:
        if profile.match_rules.default_fallback:
            return profile.scene_id
    return profiles[0].scene_id if profiles else preferred


class PerceptionStrategyRuntime:
    """Stateful S1–S7 strategy coordinator backed by a pluggable `SceneProfileRegistry`."""

    def __init__(
        self,
        *,
        scene_registry: SceneProfileRegistry | None = None,
        default_scene: str = "casual_media",
        monotonic_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._lock = threading.RLock()
        self._registry = scene_registry if scene_registry is not None else create_default_scene_registry()
        self._monotonic = monotonic_fn
        self._manual_mode = ManualPinnedModeStrategy()
        self._default_scene = _pick_default_scene_id(self._registry, default_scene)
        self._pinned_scene: str | None = None
        self._current_scene_id: str = self._default_scene
        self._current_scene_since: float = 0.0
        self._last_resolution: ModeResolutionResult = ModeResolutionResult(
            scene_id=self._default_scene,
            source="default",
            reason="initial",
            switched=False,
        )
        self._active_bundle: ResolvedStrategyBundle = self._registry.resolve_bundle(self._default_scene)

    @property
    def scene_registry(self) -> SceneProfileRegistry:
        return self._registry

    @property
    def pinned_scene(self) -> str | None:
        with self._lock:
            return self._pinned_scene

    @property
    def active_scene_id(self) -> str:
        with self._lock:
            return self._current_scene_id

    @property
    def active_bundle(self) -> ResolvedStrategyBundle:
        with self._lock:
            return self._active_bundle

    @property
    def last_resolution(self) -> ModeResolutionResult:
        with self._lock:
            return self._last_resolution

    def reset(self, *, clear_pin: bool = False) -> None:
        """Reset transient scene hysteresis while optionally preserving the user's manual pin."""
        with self._lock:
            if clear_pin:
                self._pinned_scene = None
            target = self._pinned_scene or self._default_scene
            self._current_scene_id = target
            self._current_scene_since = 0.0
            self._active_bundle = self._registry.resolve_bundle(target)
            self._last_resolution = ModeResolutionResult(
                scene_id=target,
                source="manual" if self._pinned_scene else "default",
                reason="reset",
                switched=False,
            )

    def set_pinned_scene(self, scene_id_or_alias: str | None) -> str | None:
        """Pin a scene by canonical ID/alias, or pass `None`/`'auto'` to restore auto routing."""
        raw = str(scene_id_or_alias or "").strip()
        with self._lock:
            if raw.casefold() in _UNPIN_TOKENS:
                self._pinned_scene = None
                self._current_scene_since = 0.0
                return None
            resolved = self._registry.normalize_scene_id(raw)
            if not resolved:
                raise ValueError(f"Unknown perception scene: {raw!r}")
            now = self._monotonic()
            switched = resolved != self._current_scene_id
            self._pinned_scene = resolved
            self._current_scene_id = resolved
            self._current_scene_since = now
            self._active_bundle = self._registry.resolve_bundle(resolved)
            self._last_resolution = ModeResolutionResult(
                scene_id=resolved,
                source="manual",
                reason="pinned_scene",
                switched=switched,
            )
            return resolved

    def resolve(
        self,
        signals: SceneActivitySignals,
        *,
        now: float | None = None,
    ) -> tuple[ModeResolutionResult, ResolvedStrategyBundle]:
        """Run S1 ModeResolutionStrategy across YAML profiles and update the active bundle."""
        mono = self._monotonic() if now is None else float(now)
        with self._lock:
            # Live camera calls always take priority over a screen-share manual pin, and
            # ending a camera call clears hysteresis immediately so screen scenes resume.
            effective_pin = None if signals.camera_call else self._pinned_scene
            leaving_camera = (
                not signals.camera_call
                and self._registry.normalize_scene_id(self._current_scene_id) == "camera_call"
            )
            since = 0.0 if leaving_camera else self._current_scene_since
            context = ModeResolutionContext(
                signals=signals,
                pinned_scene=effective_pin,
                current_scene="" if leaving_camera else self._current_scene_id,
                current_scene_since=since,
                now=mono,
                default_scene=self._default_scene,
            )
            mode_override = self._manual_mode if effective_pin is not None else None
            result, bundle = self._registry.resolve_for_context(
                context,
                mode_strategy=mode_override,
            )
            if result.scene_id != self._current_scene_id or self._current_scene_since <= 0.0:
                self._current_scene_since = mono
            self._current_scene_id = result.scene_id
            self._last_resolution = result
            self._active_bundle = bundle
            return result, bundle

    def list_scene_profiles(self, *, selectable_only: bool = False) -> list[dict[str, Any]]:
        """Serialize all registered YAML scene profiles for status/UI discovery."""
        with self._lock:
            return [
                serialize_scene_profile(profile)
                for profile in self._registry.list_profiles(selectable_only=selectable_only)
            ]

    def status_dict(self) -> dict[str, Any]:
        """Return a JSON-serializable runtime snapshot of active strategies and loaded scenes."""
        with self._lock:
            bundle = self._active_bundle
            resolution = self._last_resolution
            return {
                "activeSceneId": self._current_scene_id,
                "pinnedScene": self._pinned_scene,
                "resolutionSource": resolution.source,
                "resolutionReason": resolution.reason,
                "activeStrategies": {
                    "modeResolution": bundle.mode_resolution.strategy_id,
                    "ingestion": bundle.ingestion.strategy_id,
                    "vlmPerception": bundle.vlm_perception.strategy_id,
                    "memory": bundle.memory.strategy_id,
                    "freshness": bundle.freshness.strategy_id,
                    "proactive": [binding.strategy_id for binding in bundle.profile.proactive],
                    "contextRender": bundle.context_render.strategy_id,
                },
                "availableScenes": self.list_scene_profiles(selectable_only=False),
            }


__all__ = [
    "PerceptionStrategyRuntime",
    "serialize_scene_profile",
]
