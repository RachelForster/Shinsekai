"""Core domain models, two-tier caches, policy, and gatekeeper for real-time perception."""

from core.perception.cache import PERCEPTION_CONTEXT_MARKER, RPInputCache
from core.perception.gatekeeper import GatekeeperVerdict, PerceptionGatekeeper
from core.perception.models import (
    CachedPerceptionEvent,
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionEvent,
    PerceptionFrame,
    RawPerceptionSnapshot,
    ReflexDecision,
    SceneType,
    normalize_scene_type,
)
from core.perception.pacing import (
    AdaptivePacingProfile,
    SceneActivitySignals,
    compute_adaptive_pacing,
    resolve_effective_scene,
)
from core.perception.policy import (
    DEFAULT_SCREEN_OCR_POLICY,
    PerceptionMemoryPolicy,
    ScreenOcrPolicy,
    VisionMemoryPolicy,
    is_page_text,
)
from core.perception.raw_buffer import PerceptionRawBuffer
from core.perception.strategies import (
    SceneProfileRegistry,
    StrategyRegistry,
    create_default_scene_registry,
    create_default_strategy_registry,
)
from core.perception.strategy_runtime import PerceptionStrategyRuntime

__all__ = [
    "AdaptivePacingProfile",
    "CachedPerceptionEvent",
    "DEFAULT_SCREEN_OCR_POLICY",
    "GatekeeperVerdict",
    "PERCEPTION_CONTEXT_MARKER",
    "PerceptionConfig",
    "PerceptionDigestResult",
    "PerceptionEvent",
    "PerceptionFrame",
    "PerceptionGatekeeper",
    "PerceptionMemoryPolicy",
    "PerceptionRawBuffer",
    "PerceptionStrategyRuntime",
    "RPInputCache",
    "RawPerceptionSnapshot",
    "ReflexDecision",
    "SceneActivitySignals",
    "SceneProfileRegistry",
    "SceneType",
    "ScreenOcrPolicy",
    "StrategyRegistry",
    "VisionMemoryPolicy",
    "compute_adaptive_pacing",
    "create_default_scene_registry",
    "create_default_strategy_registry",
    "is_page_text",
    "normalize_scene_type",
    "resolve_effective_scene",
]
