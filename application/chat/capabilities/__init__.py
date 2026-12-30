"""Pluggable `SessionCapability` and `TurnContextProvider` abstractions."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from ai.llm.template.session import TTS_STYLE_CONTEXT_MARKER
from application.chat.capabilities.background import BackgroundTurnContextProvider
from application.chat.capabilities.character_performance import CharacterPerformanceSessionCapability
from application.chat.capabilities.character_state import (
    CharacterStateSessionCapability,
    CharacterStateTurnContextProvider,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    PluginLoadedCapabilityContext,
    SessionCapability,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    StreamingWiringCapabilityContext,
    TurnAdmissionDecision,
    TurnAdmissionRequest,
    TurnContextProvider,
    TurnUserPromptContribution,
    TurnUserPromptEnvelope,
)
from application.chat.capabilities.knowledge import (
    KnowledgeSessionCapability,
    KnowledgeTurnContextProvider,
)
from application.chat.capabilities.memory import (
    MemorySessionCapability,
    MemoryTurnContextProvider,
    is_memory_auto_enabled,
)
from application.chat.capabilities.outfit import OUTFIT_CONTEXT_MARKER, OutfitRuntimeController
from application.chat.capabilities.outfit_session import (
    OutfitBeforeChatProvider,
    OutfitPersistenceProvider,
    OutfitSessionCapability,
)
from application.chat.capabilities.perception import (
    PERCEPTION_CONFIG_KEYS,
    PerceptionSessionCapability,
    PerceptionTurnContextProvider,
)
from application.chat.capabilities.pipeline import (
    SessionCapabilitySet,
    TurnContextPipeline,
)
from application.chat.capabilities.playback import (
    PlaybackNoteSessionCapability,
    PlaybackNoteTurnContextProvider,
)
from application.chat.capabilities.relation import (
    RELATION_CONTEXT_MARKER,
    RelationSessionCapability,
    RelationTurnContextProvider,
)
from application.chat.capabilities.speak_check import SpeakCheckSessionCapability
from application.chat.capabilities.stage_notes import StageNotesSessionCapability
from application.chat.capabilities.tts_style import (
    TtsStyleSessionCapability,
    TtsStyleTurnContextProvider,
)
from application.chat.capabilities.voice_references import (
    VoiceReferenceSessionCapability,
    VoiceReferenceTurnContextProvider,
)


def build_default_turn_context_pipeline() -> TurnContextPipeline:
    """Create the default worker-side `TurnContextPipeline`."""
    return TurnContextPipeline((BackgroundTurnContextProvider(),))


def build_default_session_capabilities() -> SessionCapabilitySet:
    """Compose the built-in session capabilities for a chat runtime."""
    # Imported here: the delegation reporter imports this package's contracts.
    from application.chat.capabilities.agent_delegation import AgentDelegationSessionCapability
    from application.chat.capabilities.behavior import SessionBehaviorCapability
    from application.chat.capabilities.drawing import DrawingSessionCapability

    behavior = SessionBehaviorCapability()
    return SessionCapabilitySet(
        (
            KnowledgeSessionCapability(),
            MemorySessionCapability(),
            RelationSessionCapability(),
            OutfitSessionCapability(),
            PerceptionSessionCapability(),
            behavior,
            TtsStyleSessionCapability(),
            VoiceReferenceSessionCapability(),
            PlaybackNoteSessionCapability(),
            CharacterStateSessionCapability(),
            CharacterPerformanceSessionCapability(),
            StageNotesSessionCapability(),
            SpeakCheckSessionCapability(),
            DrawingSessionCapability(),
            AgentDelegationSessionCapability(behavior=behavior),  # reports wait while it runs
        ),
        default_turn_providers=(BackgroundTurnContextProvider(),),
    )


def get_turn_context_pipeline(runtime: Any) -> TurnContextPipeline:
    """Return `runtime.turn_context_pipeline`, lazily attaching a default pipeline if absent."""
    pipeline = getattr(runtime, "turn_context_pipeline", None)
    if isinstance(pipeline, TurnContextPipeline):
        return pipeline
    pipeline = build_default_turn_context_pipeline()
    if runtime is not None:
        try:
            runtime.turn_context_pipeline = pipeline
        except Exception:
            pass
    return pipeline


__all__ = [
    "BackgroundTurnContextProvider",
    "BaseSessionCapability",
    "BaseTurnContextProvider",
    "CharacterPerformanceSessionCapability",
    "CharacterStateSessionCapability",
    "CharacterStateTurnContextProvider",
    "KnowledgeSessionCapability",
    "KnowledgeTurnContextProvider",
    "MemorySessionCapability",
    "MemoryTurnContextProvider",
    "OUTFIT_CONTEXT_MARKER",
    "OutfitBeforeChatProvider",
    "OutfitPersistenceProvider",
    "OutfitRuntimeController",
    "OutfitSessionCapability",
    "PERCEPTION_CONFIG_KEYS",
    "PerceptionSessionCapability",
    "PerceptionTurnContextProvider",
    "PlaybackNoteSessionCapability",
    "PlaybackNoteTurnContextProvider",
    "PluginLoadedCapabilityContext",
    "RELATION_CONTEXT_MARKER",
    "RelationSessionCapability",
    "RelationTurnContextProvider",
    "SessionBehaviorCapability",
    "SessionCapability",
    "SessionCapabilitySet",
    "SessionRuntimeCapabilityContext",
    "SpeakCheckSessionCapability",
    "StageNotesSessionCapability",
    "StartupCapabilityContext",
    "StreamingWiringCapabilityContext",
    "TTS_STYLE_CONTEXT_MARKER",
    "TtsStyleSessionCapability",
    "TtsStyleTurnContextProvider",
    "VoiceReferenceSessionCapability",
    "VoiceReferenceTurnContextProvider",
    "TurnAdmissionDecision",
    "TurnAdmissionRequest",
    "TurnContextPipeline",
    "TurnContextProvider",
    "TurnUserPromptContribution",
    "TurnUserPromptEnvelope",
    "build_default_session_capabilities",
    "build_default_turn_context_pipeline",
    "get_turn_context_pipeline",
    "is_memory_auto_enabled",
]


if TYPE_CHECKING:
    from application.chat.capabilities.behavior import SessionBehaviorCapability


def __getattr__(name: str) -> Any:
    """Lazily resolve `SessionBehaviorCapability` to avoid circular imports."""
    if name == "SessionBehaviorCapability":
        from application.chat.capabilities.behavior import SessionBehaviorCapability

        return SessionBehaviorCapability
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
