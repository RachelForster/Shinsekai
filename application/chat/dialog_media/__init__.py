"""Strategies used while preparing dialog media for presentation."""

from .lookup import (
    AssetCandidate,
    AssetCatalog,
    AssetIdMatch,
    AssetLookupRequest,
    AssetLookupResult,
    AssetLookupStrategy,
    CompositeAssetLookupStrategy,
    create_asset_lookup_strategy,
    MessageAssetIdLookupStrategy,
    VectorDatabaseAssetLookupStrategy,
)
from .models import TtsGenerationRequest
from .resolver import (
    AssetResolver,
    ResolvedAsset,
    ResolvedSpriteAsset,
    SpriteAssetResolver,
    asset_candidates,
)
from .catalogs import build_session_asset_catalogs
from .tts_generation import DefaultTtsGenerationStrategy, TtsGenerationStrategy
from .tts_synthesis import (
    PlannedTtsSegment,
    TtsSynthesisPlan,
    build_character_model_payload,
    execute_tts_synthesis_plan,
    plan_character_tts_synthesis,
)

__all__ = [
    "AssetCandidate",
    "AssetCatalog",
    "AssetIdMatch",
    "AssetLookupRequest",
    "AssetLookupResult",
    "AssetLookupStrategy",
    "AssetResolver",
    "asset_candidates",
    "build_character_model_payload",
    "build_session_asset_catalogs",
    "CompositeAssetLookupStrategy",
    "create_asset_lookup_strategy",
    "DefaultTtsGenerationStrategy",
    "execute_tts_synthesis_plan",
    "MessageAssetIdLookupStrategy",
    "PlannedTtsSegment",
    "plan_character_tts_synthesis",
    "ResolvedAsset",
    "ResolvedSpriteAsset",
    "SpriteAssetResolver",
    "TtsGenerationRequest",
    "TtsGenerationStrategy",
    "TtsSynthesisPlan",
    "VectorDatabaseAssetLookupStrategy",
]
