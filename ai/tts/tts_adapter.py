"""Compatibility re-export facade for built-in TTS adapters.

Concrete implementations now live under :mod:`ai.tts.adapters`.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

# Keep stdlib/requests module attributes on this facade so legacy tests using
# monkeypatch.setattr("ai.tts.tts_adapter.requests.Session.get" / "subprocess.Popen" / "time.sleep")
# continue to patch the shared runtime modules cleanly.
import requests  # noqa: F401
import subprocess  # noqa: F401
import time  # noqa: F401

from ai.tts.adapters import (
    CosyVoiceAdapter,
    KaggleGPTSoVitsAdapter,
    LocalHttpTTSAdapter,
    is_kaggle_path as _is_kaggle_path,
    is_local_server_url as _is_local_server_url,
    wait_for_http_service_ready as _wait_for_http_service_ready,
)
from sdk.adapters import TTSAdapter

if TYPE_CHECKING:
    from ai.tts.adapters import (
        PRETRAINED_MODEL_CANDIDATES,
        GPTSoVitsAdapter,
        GenieTTSAdapter,
        IndexTTSAdapter,
        Qwen3TTSLlamaAdapter,
        resolve_pretrained_base_models,
    )

_LAZY_ADAPTER_EXPORTS = frozenset(
    {
        "GPTSoVitsAdapter",
        "GenieTTSAdapter",
        "IndexTTSAdapter",
        "PRETRAINED_MODEL_CANDIDATES",
        "Qwen3TTSLlamaAdapter",
        "resolve_pretrained_base_models",
    }
)


def __getattr__(name: str) -> Any:
    if name in _LAZY_ADAPTER_EXPORTS:
        import ai.tts.adapters as adapters_pkg

        value = getattr(adapters_pkg, name)
        globals()[name] = value
        return value
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

__all__ = [
    "CosyVoiceAdapter",
    "GPTSoVitsAdapter",
    "GenieTTSAdapter",
    "IndexTTSAdapter",
    "KaggleGPTSoVitsAdapter",
    "LocalHttpTTSAdapter",
    "PRETRAINED_MODEL_CANDIDATES",
    "Qwen3TTSLlamaAdapter",
    "TTSAdapter",
    "_is_kaggle_path",
    "_is_local_server_url",
    "_wait_for_http_service_ready",
    "resolve_pretrained_base_models",
]
