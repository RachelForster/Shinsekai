"""Single source of truth for built-in AI provider specifications and capabilities."""

from __future__ import annotations

from config.specs.llm import (
    LLM_PROVIDER_SPECS,
    LlmProviderSpec,
    get_llm_provider_spec,
)
from config.specs.t2i import (
    T2I_PROVIDER_SPECS,
    T2iProviderKind,
    T2iProviderSpec,
    get_t2i_provider_spec,
)
from config.specs.tts import (
    BUILTIN_TTS_SERVER_URLS,
    DEFAULT_TTS_SERVER_URL,
    FISH_AUDIO_GGUF_DEFAULT_URL,
    FISH_AUDIO_LOCAL_DEFAULT_URL,
    HTTPS_DEFAULT_TTS_SERVER_URL,
    LEGACY_DEFAULT_TTS_SERVER_URL,
    QWEN3_TTS_GGUF_DEFAULT_URL,
    TTS_NONE_ALIASES,
    TTS_PROVIDER_ALIASES,
    TTS_PROVIDER_SPECS,
    TtsProviderSpec,
    TtsTransportKind,
    TtsWorkPathMode,
    get_tts_provider_spec,
    normalize_tts_provider_slug,
    tts_provider_supports_work_path,
)
from config.specs.vision import (
    VISION_PROVIDER_SPECS,
    VisionProviderSpec,
    get_vision_provider_spec,
)

__all__ = [
    "BUILTIN_TTS_SERVER_URLS",
    "DEFAULT_TTS_SERVER_URL",
    "FISH_AUDIO_GGUF_DEFAULT_URL",
    "FISH_AUDIO_LOCAL_DEFAULT_URL",
    "HTTPS_DEFAULT_TTS_SERVER_URL",
    "LEGACY_DEFAULT_TTS_SERVER_URL",
    "LLM_PROVIDER_SPECS",
    "LlmProviderSpec",
    "QWEN3_TTS_GGUF_DEFAULT_URL",
    "T2I_PROVIDER_SPECS",
    "T2iProviderKind",
    "T2iProviderSpec",
    "TTS_NONE_ALIASES",
    "TTS_PROVIDER_ALIASES",
    "TTS_PROVIDER_SPECS",
    "TtsProviderSpec",
    "TtsTransportKind",
    "TtsWorkPathMode",
    "VISION_PROVIDER_SPECS",
    "VisionProviderSpec",
    "get_llm_provider_spec",
    "get_t2i_provider_spec",
    "get_tts_provider_spec",
    "get_vision_provider_spec",
    "normalize_tts_provider_slug",
    "tts_provider_supports_work_path",
]
