"""YAML-backed auto-discovered SceneProfileRegistry obeying the Open-Closed Principle."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

import yaml

from core.perception.strategies.contracts import (
    ModeResolutionContext,
    ModeResolutionResult,
    ResolvedStrategyBundle,
    SceneMatchRules,
    SceneProfileSpec,
    StrategyBinding,
)
from core.perception.strategies.mode_resolution import (
    HybridCloudGuidedStrategy,
    ModeResolutionStrategy,
)
from core.perception.strategies.proactive import CompositeProactiveStrategy
from core.perception.strategies.registry import StrategyRegistry, StrategyRegistryError

DEFAULT_SCENES_DIR = Path(__file__).resolve().parent.parent / "scenes"

_ALLOWED_MATCH_RULE_KEYS: frozenset[str] = frozenset(
    {
        "camera_call",
        "player_busy",
        "post_combat_breather",
        "has_active_game",
        "has_recent_highlight",
        "has_recent_cursor",
        "min_subtitle_count_30s",
        "max_subtitle_count_30s",
        "min_static_duration_sec",
        "max_static_duration_sec",
        "min_visual_cuts_30s",
        "max_visual_cuts_30s",
        "explicit_scenes",
        "cloud_scenes",
        "moods",
        "default_fallback",
        "any_of",
    }
)

_REQUIRED_SINGLE_SLOTS: tuple[str, ...] = (
    "ingestion",
    "vlm_perception",
    "memory",
    "freshness",
    "context_render",
)


class SceneProfileLoadError(ValueError):
    """Raised when a scene YAML file or profile definition is invalid."""


def _source_label(source: Path | None) -> str:
    return str(source) if source is not None else "<inline>"


def _opt_bool(raw: Any, key: str, source: Path | None) -> bool | None:
    if raw is None:
        return None
    if not isinstance(raw, bool):
        raise SceneProfileLoadError(f"{_source_label(source)}: {key!r} must be a boolean")
    return raw


def _opt_int(raw: Any, key: str, source: Path | None) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise SceneProfileLoadError(f"{_source_label(source)}: {key!r} must be an integer")
    return raw


def _opt_float(raw: Any, key: str, source: Path | None) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise SceneProfileLoadError(f"{_source_label(source)}: {key!r} must be a number")
    return float(raw)


def _str_tuple(raw: Any, key: str, source: Path | None) -> tuple[str, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, list):
        raise SceneProfileLoadError(f"{_source_label(source)}: {key!r} must be a list of strings")
    out: list[str] = []
    for item in raw:
        clean = str(item or "").strip()
        if clean:
            out.append(clean)
    return tuple(out)


def _parse_match_rules(raw: Any, *, source: Path | None) -> SceneMatchRules:
    if raw is None:
        return SceneMatchRules()
    if not isinstance(raw, Mapping):
        raise SceneProfileLoadError(f"{_source_label(source)}: 'match_rules' must be a mapping")
    unknown = set(raw.keys()) - _ALLOWED_MATCH_RULE_KEYS
    if unknown:
        raise SceneProfileLoadError(
            f"{_source_label(source)}: unknown match_rules key(s): {sorted(unknown)}"
        )
    branches: list[SceneMatchRules] = []
    raw_any_of = raw.get("any_of")
    if raw_any_of is not None:
        if not isinstance(raw_any_of, list):
            raise SceneProfileLoadError(f"{_source_label(source)}: 'any_of' must be a list")
        branches = [_parse_match_rules(item, source=source) for item in raw_any_of]

    return SceneMatchRules(
        camera_call=_opt_bool(raw.get("camera_call"), "camera_call", source),
        player_busy=_opt_bool(raw.get("player_busy"), "player_busy", source),
        post_combat_breather=_opt_bool(
            raw.get("post_combat_breather"), "post_combat_breather", source
        ),
        has_active_game=_opt_bool(raw.get("has_active_game"), "has_active_game", source),
        has_recent_highlight=_opt_bool(
            raw.get("has_recent_highlight"), "has_recent_highlight", source
        ),
        has_recent_cursor=_opt_bool(raw.get("has_recent_cursor"), "has_recent_cursor", source),
        min_subtitle_count_30s=_opt_int(
            raw.get("min_subtitle_count_30s"), "min_subtitle_count_30s", source
        ),
        max_subtitle_count_30s=_opt_int(
            raw.get("max_subtitle_count_30s"), "max_subtitle_count_30s", source
        ),
        min_static_duration_sec=_opt_float(
            raw.get("min_static_duration_sec"), "min_static_duration_sec", source
        ),
        max_static_duration_sec=_opt_float(
            raw.get("max_static_duration_sec"), "max_static_duration_sec", source
        ),
        min_visual_cuts_30s=_opt_int(raw.get("min_visual_cuts_30s"), "min_visual_cuts_30s", source),
        max_visual_cuts_30s=_opt_int(raw.get("max_visual_cuts_30s"), "max_visual_cuts_30s", source),
        explicit_scenes=_str_tuple(raw.get("explicit_scenes"), "explicit_scenes", source),
        cloud_scenes=_str_tuple(raw.get("cloud_scenes"), "cloud_scenes", source),
        moods=_str_tuple(raw.get("moods"), "moods", source),
        default_fallback=bool(raw.get("default_fallback", False)),
        any_of=tuple(branches),
    )


def _parse_binding(raw: Any, *, field_name: str, source: Path | None) -> StrategyBinding:
    if isinstance(raw, str):
        clean = raw.strip()
        if not clean:
            raise SceneProfileLoadError(
                f"{_source_label(source)}: strategy {field_name!r} id must not be empty"
            )
        return StrategyBinding(strategy_id=clean)
    if isinstance(raw, Mapping):
        clean_id = str(raw.get("id") or raw.get("strategy_id") or "").strip()
        if not clean_id:
            raise SceneProfileLoadError(
                f"{_source_label(source)}: strategy {field_name!r} requires non-empty 'id'"
            )
        raw_params = raw.get("params")
        if raw_params is None:
            params: dict[str, Any] = {}
        elif isinstance(raw_params, Mapping):
            params = dict(raw_params)
        else:
            raise SceneProfileLoadError(
                f"{_source_label(source)}: strategy {field_name!r}.params must be a mapping"
            )
        return StrategyBinding(strategy_id=clean_id, params=params)
    raise SceneProfileLoadError(
        f"{_source_label(source)}: strategy {field_name!r} must be a string or mapping"
    )


def _parse_scene_profile(raw: Any, *, source: Path | None = None) -> SceneProfileSpec:
    if not isinstance(raw, Mapping):
        raise SceneProfileLoadError(f"{_source_label(source)}: scene YAML root must be a mapping")
    scene_id = str(raw.get("scene_id") or "").strip()
    if not scene_id:
        raise SceneProfileLoadError(f"{_source_label(source)}: 'scene_id' is required")
    title_key = str(raw.get("title_key") or "").strip()
    if not title_key:
        raise SceneProfileLoadError(f"{_source_label(source)}: 'title_key' is required")

    raw_priority = raw.get("priority", 50)
    if isinstance(raw_priority, bool) or not isinstance(raw_priority, int):
        raise SceneProfileLoadError(f"{_source_label(source)}: 'priority' must be an integer")

    strategies_raw = raw.get("strategies")
    if not isinstance(strategies_raw, Mapping):
        raise SceneProfileLoadError(f"{_source_label(source)}: 'strategies' mapping is required")

    for required_slot in _REQUIRED_SINGLE_SLOTS:
        if required_slot not in strategies_raw:
            raise SceneProfileLoadError(
                f"{_source_label(source)}: missing required strategy slot {required_slot!r}"
            )

    raw_mode = strategies_raw.get("mode_resolution")
    mode_binding = (
        _parse_binding(raw_mode, field_name="mode_resolution", source=source)
        if raw_mode is not None
        else StrategyBinding("hybrid_cloud_guided")
    )

    raw_proactive = strategies_raw.get("proactive")
    if raw_proactive is None:
        proactive_bindings: tuple[StrategyBinding, ...] = ()
    elif isinstance(raw_proactive, list):
        proactive_bindings = tuple(
            _parse_binding(item, field_name=f"proactive[{idx}]", source=source)
            for idx, item in enumerate(raw_proactive)
        )
    else:
        proactive_bindings = (_parse_binding(raw_proactive, field_name="proactive", source=source),)

    return SceneProfileSpec(
        scene_id=scene_id,
        title_key=title_key,
        description_key=str(raw.get("description_key") or "").strip(),
        priority=raw_priority,
        aliases=_str_tuple(raw.get("aliases"), "aliases", source),
        selectable=bool(raw.get("selectable", True)),
        match_rules=_parse_match_rules(raw.get("match_rules"), source=source),
        mode_resolution=mode_binding,
        ingestion=_parse_binding(strategies_raw["ingestion"], field_name="ingestion", source=source),
        vlm_perception=_parse_binding(
            strategies_raw["vlm_perception"], field_name="vlm_perception", source=source
        ),
        memory=_parse_binding(strategies_raw["memory"], field_name="memory", source=source),
        freshness=_parse_binding(strategies_raw["freshness"], field_name="freshness", source=source),
        proactive=proactive_bindings,
        context_render=_parse_binding(
            strategies_raw["context_render"], field_name="context_render", source=source
        ),
        delivery_hint_key=str(raw.get("delivery_hint_key") or "").strip(),
        source_path=source,
    )


class SceneProfileRegistry:
    """Auto-discovering registry mapping YAML scene definitions to resolved strategy bundles."""

    def __init__(self, strategy_registry: StrategyRegistry) -> None:
        self._strategies = strategy_registry
        self._profiles: dict[str, SceneProfileSpec] = {}
        self._bundles: dict[str, ResolvedStrategyBundle] = {}
        self._aliases: dict[str, str] = {}
        self._default_mode_strategy: ModeResolutionStrategy = HybridCloudGuidedStrategy()

    def _build_bundle(self, profile: SceneProfileSpec) -> ResolvedStrategyBundle:
        try:
            mode_strategy = self._strategies.create(
                "mode_resolution",
                profile.mode_resolution.strategy_id,
                profile.mode_resolution.params,
            )
            ingestion = self._strategies.create(
                "ingestion",
                profile.ingestion.strategy_id,
                profile.ingestion.params,
            )
            vlm_perception = self._strategies.create(
                "vlm_perception",
                profile.vlm_perception.strategy_id,
                profile.vlm_perception.params,
            )
            memory = self._strategies.create(
                "memory",
                profile.memory.strategy_id,
                profile.memory.params,
            )
            freshness = self._strategies.create(
                "freshness",
                profile.freshness.strategy_id,
                profile.freshness.params,
            )
            proactive_children = [
                self._strategies.create("proactive", binding.strategy_id, binding.params)
                for binding in profile.proactive
            ]
            context_render = self._strategies.create(
                "context_render",
                profile.context_render.strategy_id,
                profile.context_render.params,
            )
        except StrategyRegistryError as exc:
            raise SceneProfileLoadError(
                f"Failed to resolve strategies for scene {profile.scene_id!r} "
                f"({_source_label(profile.source_path)}): {exc}"
            ) from exc

        return ResolvedStrategyBundle(
            profile=profile,
            mode_resolution=mode_strategy,
            ingestion=ingestion,
            vlm_perception=vlm_perception,
            memory=memory,
            freshness=freshness,
            proactive=CompositeProactiveStrategy(proactive_children),
            context_render=context_render,
        )

    def register_profile(
        self,
        profile: SceneProfileSpec,
        *,
        overwrite: bool = False,
    ) -> SceneProfileSpec:
        """Validate, instantiate, and register a `SceneProfileSpec` and its aliases."""
        clean_id = str(profile.scene_id or "").strip()
        if not clean_id:
            raise SceneProfileLoadError("Scene profile requires a non-empty 'scene_id'")
        norm_id = clean_id.casefold()

        existing_target = self._aliases.get(norm_id)
        canonical_key: str | None = None
        if existing_target is not None:
            if existing_target == clean_id:
                if not overwrite:
                    raise SceneProfileLoadError(f"Duplicate scene_id {clean_id!r}")
                canonical_key = clean_id
            elif overwrite and existing_target.casefold() == norm_id:
                canonical_key = existing_target
            else:
                raise SceneProfileLoadError(
                    f"Scene id {clean_id!r} conflicts with existing scene or alias {existing_target!r}"
                )

        allowed_targets = {clean_id} | ({canonical_key} if canonical_key is not None else set())
        alias_keys = [norm_id]
        for alias in profile.aliases:
            norm = alias.strip().casefold()
            if not norm or norm in alias_keys:
                continue
            alias_target = self._aliases.get(norm)
            if alias_target is not None and alias_target not in allowed_targets:
                if not overwrite or alias_target.casefold() == norm:
                    raise SceneProfileLoadError(
                        f"Alias {alias!r} in {clean_id!r} conflicts with {alias_target!r}"
                    )
            alias_keys.append(norm)

        bundle = self._build_bundle(profile)

        if overwrite and canonical_key is not None:
            self._profiles.pop(canonical_key, None)
            self._bundles.pop(canonical_key, None)
            stale = [k for k, target in self._aliases.items() if target in allowed_targets]
            for key in stale:
                self._aliases.pop(key, None)

        self._profiles[clean_id] = profile
        self._bundles[clean_id] = bundle
        for key in alias_keys:
            self._aliases[key] = clean_id
        return profile

    def load_file(self, path: Path | str, *, overwrite: bool = False) -> SceneProfileSpec:
        """Load and register one YAML scene profile file."""
        file_path = Path(path)
        try:
            text = file_path.read_text(encoding="utf-8")
            raw = yaml.safe_load(text)
        except (OSError, yaml.YAMLError) as exc:
            raise SceneProfileLoadError(f"Failed to read scene YAML {file_path}: {exc}") from exc
        profile = _parse_scene_profile(raw, source=file_path)
        return self.register_profile(profile, overwrite=overwrite)

    def load_directory(
        self,
        directory: Path | str | None = None,
        *,
        overwrite: bool = False,
    ) -> tuple[SceneProfileSpec, ...]:
        """Auto-discover and load all `*.yaml` / `*.yml` files in `directory`."""
        dir_path = DEFAULT_SCENES_DIR if directory is None else Path(directory)
        if not dir_path.is_dir():
            raise SceneProfileLoadError(f"Scenes directory does not exist: {dir_path}")
        loaded: list[SceneProfileSpec] = []
        for entry in sorted(dir_path.iterdir()):
            if not entry.is_file():
                continue
            if entry.name.startswith("_"):
                continue
            if entry.suffix.lower() not in {".yaml", ".yml"}:
                continue
            loaded.append(self.load_file(entry, overwrite=overwrite))
        return tuple(loaded)

    def normalize_scene_id(self, raw: str | None) -> str:
        """Resolve a canonical scene ID from an exact ID or alias, or empty string if unknown."""
        clean = str(raw or "").strip().casefold()
        if not clean:
            return ""
        return self._aliases.get(clean, "")

    def get_profile(self, scene_id_or_alias: str) -> SceneProfileSpec:
        """Return the registered `SceneProfileSpec` for `scene_id_or_alias`."""
        resolved_id = self.normalize_scene_id(scene_id_or_alias)
        if not resolved_id:
            raise KeyError(f"Unknown perception scene: {scene_id_or_alias!r}")
        return self._profiles[resolved_id]

    def list_profiles(self, *, selectable_only: bool = False) -> tuple[SceneProfileSpec, ...]:
        """Return registered profiles sorted by descending priority."""
        items = [
            profile
            for profile in self._profiles.values()
            if not selectable_only or profile.selectable
        ]
        items.sort(key=lambda p: (-p.priority, p.scene_id))
        return tuple(items)

    def resolve_bundle(self, scene_id_or_alias: str) -> ResolvedStrategyBundle:
        """Return the instantiated `ResolvedStrategyBundle` for `scene_id_or_alias`."""
        resolved_id = self.normalize_scene_id(scene_id_or_alias)
        if not resolved_id:
            raise KeyError(f"Unknown perception scene: {scene_id_or_alias!r}")
        return self._bundles[resolved_id]

    def resolve_for_context(
        self,
        context: ModeResolutionContext,
        *,
        mode_strategy: ModeResolutionStrategy | None = None,
    ) -> tuple[ModeResolutionResult, ResolvedStrategyBundle]:
        """Run S1 mode resolution across registered profiles and return the active strategy bundle."""
        profiles = self.list_profiles()
        if not profiles:
            raise SceneProfileLoadError("No scene profiles loaded in SceneProfileRegistry")
        if mode_strategy is not None:
            result = mode_strategy.resolve(context, profiles)
            return result, self.resolve_bundle(result.scene_id)

        pinned_id = self.normalize_scene_id(context.pinned_scene)
        if pinned_id:
            current_norm = self.normalize_scene_id(context.current_scene)
            result = ModeResolutionResult(
                scene_id=pinned_id,
                source="manual",
                reason="pinned_scene",
                switched=bool(pinned_id != current_norm),
            )
            return result, self.resolve_bundle(pinned_id)

        result = self._default_mode_strategy.resolve(context, profiles)
        return result, self.resolve_bundle(result.scene_id)


__all__ = [
    "DEFAULT_SCENES_DIR",
    "SceneProfileLoadError",
    "SceneProfileRegistry",
]
