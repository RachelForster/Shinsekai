"""Built-in concrete TTS adapter implementations and shared HTTP helpers."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from ai.tts.adapters.cosyvoice import CosyVoiceAdapter
from ai.tts.adapters.deepseek_tts import DeepSeekTtsAdapter
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.adapters.elevenlabs_tts import ElevenLabsTtsAdapter
from ai.tts.adapters.fish_audio_cloud import FishAudioCloudAdapter
from ai.tts.adapters.kaggle_gpt_sovits import KaggleGPTSoVitsAdapter, is_kaggle_path
from ai.tts.adapters.local_http import (
    LocalHttpTTSAdapter,
    format_http_error,
    is_local_server_url,
    wait_for_http_service_ready,
)
from ai.tts.adapters.minimax_tts import MiniMaxTtsAdapter
from ai.tts.adapters.moss_tts import MossTtsAdapter
from ai.tts.adapters.openai_tts import OpenAITtsAdapter
from ai.tts.adapters.qwen_tts import QwenTtsAdapter
from ai.tts.adapters.siliconflow_tts import SiliconFlowTtsAdapter

if TYPE_CHECKING:
    from ai.tts.adapters.fish_audio_gguf import FishAudioGgufAdapter
    from ai.tts.adapters.fish_audio_local import FishAudioLocalAdapter
    from ai.tts.adapters.genie_tts import GenieTTSAdapter
    from ai.tts.adapters.gpt_sovits import (
        PRETRAINED_MODEL_CANDIDATES,
        GPTSoVitsAdapter,
        resolve_pretrained_base_models,
    )
    from ai.tts.adapters.index_tts import IndexTTSAdapter
    from ai.tts.adapters.qwen3_tts import Qwen3TTSLlamaAdapter

_DESKTOP_EXPORTS: dict[str, tuple[str, str]] = {
    "FishAudioGgufAdapter": ("ai.tts.adapters.fish_audio_gguf", "FishAudioGgufAdapter"),
    "FishAudioLocalAdapter": ("ai.tts.adapters.fish_audio_local", "FishAudioLocalAdapter"),
    "GPTSoVitsAdapter": ("ai.tts.adapters.gpt_sovits", "GPTSoVitsAdapter"),
    "PRETRAINED_MODEL_CANDIDATES": (
        "ai.tts.adapters.gpt_sovits",
        "PRETRAINED_MODEL_CANDIDATES",
    ),
    "resolve_pretrained_base_models": (
        "ai.tts.adapters.gpt_sovits",
        "resolve_pretrained_base_models",
    ),
    "GenieTTSAdapter": ("ai.tts.adapters.genie_tts", "GenieTTSAdapter"),
    "IndexTTSAdapter": ("ai.tts.adapters.index_tts", "IndexTTSAdapter"),
    "Qwen3TTSLlamaAdapter": ("ai.tts.adapters.qwen3_tts", "Qwen3TTSLlamaAdapter"),
}


def __getattr__(name: str) -> Any:
    target = _DESKTOP_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    from importlib import import_module

    value = getattr(import_module(module_name), attr_name)
    globals()[name] = value
    return value


__all__ = [
    "CosyVoiceAdapter",
    "DeepSeekTtsAdapter",
    "DoubaoTtsAdapter",
    "ElevenLabsTtsAdapter",
    "FishAudioCloudAdapter",
    "FishAudioGgufAdapter",
    "FishAudioLocalAdapter",
    "GPTSoVitsAdapter",
    "GenieTTSAdapter",
    "IndexTTSAdapter",
    "KaggleGPTSoVitsAdapter",
    "LocalHttpTTSAdapter",
    "MiniMaxTtsAdapter",
    "MossTtsAdapter",
    "OpenAITtsAdapter",
    "PRETRAINED_MODEL_CANDIDATES",
    "Qwen3TTSLlamaAdapter",
    "QwenTtsAdapter",
    "SiliconFlowTtsAdapter",
    "format_http_error",
    "is_kaggle_path",
    "is_local_server_url",
    "resolve_pretrained_base_models",
    "wait_for_http_service_ready",
]
