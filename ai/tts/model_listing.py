"""Which of a cloud TTS provider's known models an API key and voice can use.

Some providers have no "list models" API for an API key (Doubao speech: its voice list needs
AccessKey/SecretKey signing, and its voice lookup only answers for cloned voices). For those the
only reliable answer is to ask each known model for one short piece of audio, which costs a
character or two each; ``TtsProviderSpec.model_probe`` marks the providers this can do.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from config.specs import get_tts_provider_spec
from sdk.exception import AppError

ModelProbe = Callable[[Mapping[str, Any], str], bool]


def _probe_doubao(config: Mapping[str, Any], model: str) -> bool:
    from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter

    return DoubaoTtsAdapter(**dict(config)).probe_model(model)


_PROBES: dict[str, ModelProbe] = {"doubao-tts": _probe_doubao}


def probe_tts_models(provider: str, config: Mapping[str, Any]) -> list[str]:
    """The provider's known models that give audio with ``config`` (API key, voice, endpoint),
    in the spec's order. Each model is checked by its own adapter, all at once."""
    spec = get_tts_provider_spec(provider)
    probe = _PROBES.get(spec.id) if spec is not None and spec.model_probe else None
    if spec is None or probe is None or not spec.known_models:
        raise AppError(
            "tts_models_unsupported",
            params={"provider": str(provider or "")},
            fallback_message="This voice provider cannot list its models.",
        )
    if not str(config.get("api_key") or "").strip():
        raise AppError(
            "tts_api_key_required",
            params={"provider": spec.catalog_label or spec.id},
            fallback_message="Enter the API key first.",
        )
    models: Sequence[str] = spec.known_models
    with ThreadPoolExecutor(max_workers=len(models), thread_name_prefix="tts-model-probe") as pool:
        usable = list(pool.map(lambda model: probe(config, model), models))
    return [model for model, ok in zip(models, usable) if ok]


__all__ = ["probe_tts_models"]
