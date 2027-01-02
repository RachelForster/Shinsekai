"""List the voice models an API key and voice can use, for the voice settings' model field."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ai.tts.model_listing import probe_tts_models
from config.providers.tts_cloud import merge_tts_factory_kwargs


def list_tts_models(payload: Mapping[str, Any], api_config: Any = None) -> list[dict[str, Any]]:
    """``payload`` is ``{"provider": ..., "config": <the form's unsaved values>}``.

    Values left empty in the form (most often the API key) come from the saved settings,
    the same way the voice adapter gets them when chatting."""
    provider = str(payload.get("provider") or "").strip()
    draft = payload.get("config")
    draft = draft if isinstance(draft, Mapping) else {}
    saved = merge_tts_factory_kwargs(api_config, provider, {}) if api_config is not None else {}
    config = dict(saved)
    config.update({key: value for key, value in draft.items() if value not in (None, "")})
    return [{"id": model, "tags": []} for model in probe_tts_models(provider, config)]


__all__ = ["list_tts_models"]
