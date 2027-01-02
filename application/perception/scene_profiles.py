"""Application use-cases exposing auto-discovered YAML perception scene profiles."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

from core.perception.strategies import SceneProfileRegistry, create_default_scene_registry
from core.perception.strategy_runtime import serialize_scene_profile

_UNPIN_TOKENS: frozenset[str] = frozenset({"", "auto", "none", "null"})


@lru_cache(maxsize=1)
def _default_scene_registry() -> SceneProfileRegistry:
    return create_default_scene_registry()


def list_available_scene_profiles(*, selectable_only: bool = False) -> list[dict[str, Any]]:
    """Return all auto-discovered perception scene YAML profiles for status/UI menus."""
    registry = _default_scene_registry()
    return [
        serialize_scene_profile(profile)
        for profile in registry.list_profiles(selectable_only=selectable_only)
    ]


def normalize_scene_pin_input(raw_scene: str | None) -> str | None:
    """Validate and normalize a requested scene pin ID/alias (`None` restores auto routing)."""
    clean = str(raw_scene or "").strip()
    if clean.casefold() in _UNPIN_TOKENS:
        return None
    resolved = _default_scene_registry().normalize_scene_id(clean)
    if not resolved:
        raise ValueError(f"Unknown perception scene: {clean!r}")
    return resolved


__all__ = [
    "list_available_scene_profiles",
    "normalize_scene_pin_input",
]
