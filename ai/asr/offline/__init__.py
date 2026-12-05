"""Offline speech recognition, emotion analysis, and acoustic prosody adapters."""

from __future__ import annotations

from ai.asr.offline.audio_prosody import (
    AUDIO_EXTENSIONS,
    TARGET_SAMPLE_RATE,
    analyze_audio_prosody,
    decode_audio_to_16k_mono,
    probe_audio_duration,
)
from ai.asr.offline.registry import (
    DEFAULT_OFFLINE_ASR_PROVIDER,
    configure_builtin_offline_asr_adapters,
    configure_registered_offline_asr_adapters,
    create_offline_asr_adapter,
    create_offline_asr_adapter_registry,
    get_offline_asr_adapter,
    get_offline_asr_adapter_registry,
    list_offline_asr_adapters,
    register_offline_asr_adapter,
    reset_cached_offline_asr_adapters,
)
from ai.asr.offline.sensevoice import (
    SenseVoiceOfflineASRAdapter,
    TaskUpdate,
    normalize_sensevoice_tag,
)
from ai.asr.offline.sensevoice_ort import SenseVoiceOrtPrediction, SenseVoiceOrtRunner
from sdk.adapters.asr import OfflineASRAdapter, OfflineASRResult, VoiceProsody

__all__ = [
    "AUDIO_EXTENSIONS",
    "DEFAULT_OFFLINE_ASR_PROVIDER",
    "OfflineASRAdapter",
    "OfflineASRResult",
    "SenseVoiceOfflineASRAdapter",
    "SenseVoiceOrtPrediction",
    "SenseVoiceOrtRunner",
    "TARGET_SAMPLE_RATE",
    "TaskUpdate",
    "VoiceProsody",
    "analyze_audio_prosody",
    "configure_builtin_offline_asr_adapters",
    "configure_registered_offline_asr_adapters",
    "create_offline_asr_adapter",
    "create_offline_asr_adapter_registry",
    "decode_audio_to_16k_mono",
    "get_offline_asr_adapter",
    "get_offline_asr_adapter_registry",
    "list_offline_asr_adapters",
    "normalize_sensevoice_tag",
    "probe_audio_duration",
    "register_offline_asr_adapter",
    "reset_cached_offline_asr_adapters",
]
