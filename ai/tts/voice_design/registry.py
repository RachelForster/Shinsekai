"""Use the same lazy adapter discovery as LLM and TTS, in a separate namespace."""

from core.adapters import AdapterRegistry, discover_builtin_adapters
from sdk.adapters.voice_design import VoiceDesignAdapter


def _configure(registry: AdapterRegistry[VoiceDesignAdapter]) -> None:
    discover_builtin_adapters("ai.tts.voice_design.adapters", registry)


def create_voice_design_registry() -> AdapterRegistry[VoiceDesignAdapter]:
    return AdapterRegistry(
        "VoiceDesign",
        key_normalizer=lambda key: key.strip().lower(),
        builtin_registrar=_configure,
    )


voice_design_registry = create_voice_design_registry()
