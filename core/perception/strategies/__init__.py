"""Pluggable Open-Closed Strategy interfaces, concrete implementations, and YAML Scene registry."""

from __future__ import annotations

from pathlib import Path

from core.perception.strategies.context_render import (
    CameraLiveRenderStrategy,
    ContextRenderStrategy,
    KnowledgeNotesRenderStrategy,
    NowFirstInvertedPyramidRenderStrategy,
    StoryCompanionRenderStrategy,
    register_builtin_context_render_strategies,
)
from core.perception.strategies.contracts import (
    STRATEGY_KINDS,
    ContextEntryKind,
    ContextRenderInput,
    ContextSectionKind,
    FreshnessContext,
    FreshnessPlan,
    IngestionContext,
    IngestionPlan,
    MemoryCompactionDecision,
    MemoryCompactionInput,
    MemoryPolicySpec,
    ModeResolutionContext,
    ModeResolutionResult,
    ProactiveCandidate,
    ProactiveContext,
    ProactiveDecision,
    RenderedContext,
    RenderedContextItem,
    RenderedContextSection,
    ResolvedStrategyBundle,
    SceneMatchRules,
    SceneProfileSpec,
    StrategyBinding,
    StrategyKind,
    VlmDecisionContext,
    VlmRequestPlan,
)
from core.perception.strategies.freshness import (
    BufferWaitOnlyStrategy,
    DirectCacheSnapshotStrategy,
    FreshnessStrategy,
    OnDemandSyncCaptureStrategy,
    register_builtin_freshness_strategies,
)
from core.perception.strategies.ingestion import (
    BalancedMediaIngestionStrategy,
    CameraCallIngestionStrategy,
    IngestionStrategy,
    TextDominantIngestionStrategy,
    VisualActionIngestionStrategy,
    register_builtin_ingestion_strategies,
)
from core.perception.strategies.memory import (
    ActionWindowMemoryStrategy,
    EpisodicStoryMemoryStrategy,
    KnowledgeOutlineMemoryStrategy,
    MemoryStrategy,
    ReadingFocusMemoryStrategy,
    register_builtin_memory_strategies,
)
from core.perception.strategies.mode_resolution import (
    AutoSignalHeuristicStrategy,
    HybridCloudGuidedStrategy,
    ManualPinnedModeStrategy,
    ModeResolutionStrategy,
    register_builtin_mode_resolution_strategies,
)
from core.perception.strategies.proactive import (
    CameraPresenceCheckinStrategy,
    CombatBreatherStrategy,
    CompositeProactiveStrategy,
    HighlightImmediateStrategy,
    KnowledgePointPauseStrategy,
    LiveBubblePauseSpeakStrategy,
    ProactiveStrategy,
    StrictFreshnessDropStrategy,
    register_builtin_proactive_strategies,
)
from core.perception.strategies.registry import (
    DuplicateStrategyError,
    StrategyConfigError,
    StrategyNotFoundError,
    StrategyRegistry,
    StrategyRegistryError,
)
from core.perception.strategies.scene_registry import (
    DEFAULT_SCENES_DIR,
    SceneProfileLoadError,
    SceneProfileRegistry,
)
from core.perception.strategies.vlm_perception import (
    DEFAULT_IMPORTANCE_SALIENCE_MAP,
    IMPORTANCE_LEVELS,
    FullVlmStrategy,
    OnDemandSnapshotVlmStrategy,
    Slim2bGgufVlmStrategy,
    VlmPerceptionStrategy,
    register_builtin_vlm_perception_strategies,
)


def create_default_strategy_registry() -> StrategyRegistry:
    """Create a `StrategyRegistry` pre-populated with all 27 built-in perception strategies."""
    registry = StrategyRegistry()
    register_builtin_mode_resolution_strategies(registry)
    register_builtin_ingestion_strategies(registry)
    register_builtin_vlm_perception_strategies(registry)
    register_builtin_memory_strategies(registry)
    register_builtin_freshness_strategies(registry)
    register_builtin_proactive_strategies(registry)
    register_builtin_context_render_strategies(registry)
    return registry


def create_default_scene_registry(
    *,
    strategy_registry: StrategyRegistry | None = None,
    scenes_dir: Path | str | None = None,
) -> SceneProfileRegistry:
    """Create a `SceneProfileRegistry` and auto-load all YAML profiles in `scenes_dir`."""
    reg = strategy_registry if strategy_registry is not None else create_default_strategy_registry()
    scene_registry = SceneProfileRegistry(reg)
    scene_registry.load_directory(scenes_dir or DEFAULT_SCENES_DIR)
    return scene_registry


__all__ = [
    "ActionWindowMemoryStrategy",
    "AutoSignalHeuristicStrategy",
    "BalancedMediaIngestionStrategy",
    "BufferWaitOnlyStrategy",
    "CameraCallIngestionStrategy",
    "CameraLiveRenderStrategy",
    "CameraPresenceCheckinStrategy",
    "CombatBreatherStrategy",
    "CompositeProactiveStrategy",
    "ContextEntryKind",
    "ContextRenderInput",
    "ContextRenderStrategy",
    "ContextSectionKind",
    "DEFAULT_IMPORTANCE_SALIENCE_MAP",
    "DEFAULT_SCENES_DIR",
    "DirectCacheSnapshotStrategy",
    "DuplicateStrategyError",
    "EpisodicStoryMemoryStrategy",
    "FreshnessContext",
    "FreshnessPlan",
    "FreshnessStrategy",
    "FullVlmStrategy",
    "HighlightImmediateStrategy",
    "HybridCloudGuidedStrategy",
    "IMPORTANCE_LEVELS",
    "IngestionContext",
    "IngestionPlan",
    "IngestionStrategy",
    "KnowledgeNotesRenderStrategy",
    "KnowledgeOutlineMemoryStrategy",
    "KnowledgePointPauseStrategy",
    "LiveBubblePauseSpeakStrategy",
    "ManualPinnedModeStrategy",
    "MemoryCompactionDecision",
    "MemoryCompactionInput",
    "MemoryPolicySpec",
    "MemoryStrategy",
    "ModeResolutionContext",
    "ModeResolutionResult",
    "ModeResolutionStrategy",
    "NowFirstInvertedPyramidRenderStrategy",
    "OnDemandSnapshotVlmStrategy",
    "OnDemandSyncCaptureStrategy",
    "ProactiveCandidate",
    "ProactiveContext",
    "ProactiveDecision",
    "ProactiveStrategy",
    "ReadingFocusMemoryStrategy",
    "RenderedContext",
    "RenderedContextItem",
    "RenderedContextSection",
    "ResolvedStrategyBundle",
    "STRATEGY_KINDS",
    "SceneMatchRules",
    "SceneProfileLoadError",
    "SceneProfileRegistry",
    "SceneProfileSpec",
    "Slim2bGgufVlmStrategy",
    "StoryCompanionRenderStrategy",
    "StrategyBinding",
    "StrategyConfigError",
    "StrategyKind",
    "StrategyNotFoundError",
    "StrategyRegistry",
    "StrategyRegistryError",
    "StrictFreshnessDropStrategy",
    "TextDominantIngestionStrategy",
    "VisualActionIngestionStrategy",
    "VlmDecisionContext",
    "VlmPerceptionStrategy",
    "VlmRequestPlan",
    "create_default_scene_registry",
    "create_default_strategy_registry",
]
