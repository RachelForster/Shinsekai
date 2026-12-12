"""Resolve which LLM (provider, model, credentials, tier) each AI feature uses.

Features without an override follow the main chat model.  ``llm_flex_mode``
adds ``service_tier="flex"`` for background features on providers whose spec
supports it (see ``config/specs/llm.py``); every other provider ignores it.
"""

from __future__ import annotations

from typing import Any

from config.models.llm_routing import (
    FLEX_ELIGIBLE_LLM_FEATURES,
    LLM_FEATURE_IDS,
    llm_route_model_field,
    llm_route_provider_field,
)
from config.providers.llm import (
    extract_llm_api_credentials,
    llm_provider_requires_api_key,
    merge_llm_factory_kwargs,
    resolve_llm_base_url,
)
from config.specs import get_llm_provider_spec
from sdk.adapters.storage import ReadableDocument

FLEX_SERVICE_TIER = "flex"


def api_config_of(source: Any) -> Any | None:
    """Return the ``ApiConfig`` snapshot behind a doc port, ConfigManager, or ApiConfig."""
    if source is None:
        return None
    if isinstance(source, ReadableDocument):
        return source.get()
    nested = getattr(getattr(source, "config", None), "api_config", None)
    if nested is not None:
        return nested
    if hasattr(source, "llm_provider"):
        return source
    return None


def _text_field(api_config: Any, name: str) -> str:
    value = getattr(api_config, name, "")
    return value.strip() if isinstance(value, str) else ""


def feature_llm_route(api_config: Any, feature: str) -> tuple[str, str]:
    """Return the raw ``(provider, model)`` override for ``feature`` (empty = follow main)."""
    if feature not in LLM_FEATURE_IDS or api_config is None:
        return "", ""
    return (
        _text_field(api_config, llm_route_provider_field(feature)),
        _text_field(api_config, llm_route_model_field(feature)),
    )


def extract_feature_llm_api_credentials(api_config: Any, feature: str) -> tuple[str, str, str, str]:
    """Return ``(provider, model, base_url, api_key)`` for ``feature``."""
    main_provider, main_model, main_base_url, main_key = extract_llm_api_credentials(api_config)
    route_provider, route_model = feature_llm_route(api_config, feature)
    if not route_provider or route_provider == main_provider:
        return main_provider, route_model or main_model, main_base_url, main_key
    keys = getattr(api_config, "llm_api_key", None) or {}
    models = getattr(api_config, "llm_model", None) or {}
    return (
        route_provider,
        route_model or str(models.get(route_provider, "") or ""),
        resolve_llm_base_url(api_config, route_provider),
        str(keys.get(route_provider, "") or ""),
    )


def feature_service_tier(api_config: Any, feature: str, provider: str) -> str | None:
    """Return ``"flex"`` when Flex mode applies to ``feature`` on ``provider``."""
    if api_config is None or getattr(api_config, "llm_flex_mode", False) is not True:
        return None
    if feature not in FLEX_ELIGIBLE_LLM_FEATURES:
        return None
    spec = get_llm_provider_spec(provider)
    if spec is None or not spec.supports_flex_service_tier:
        return None
    return FLEX_SERVICE_TIER


def feature_uses_dedicated_llm(source: Any, feature: str) -> bool:
    """True when ``feature`` cannot simply reuse the main chat adapter."""
    api_config = api_config_of(source)
    if api_config is None:
        return False
    route_provider, route_model = feature_llm_route(api_config, feature)
    if route_provider or route_model:
        return True
    main_provider = extract_llm_api_credentials(api_config)[0]
    return feature_service_tier(api_config, feature, main_provider) is not None


def resolve_feature_llm_factory_kwargs(source: Any, feature: str) -> dict[str, Any] | None:
    """Build adapter factory kwargs for ``feature``; ``None`` when its config is incomplete."""
    api_config = api_config_of(source)
    if api_config is None:
        return None
    provider, model, base_url, api_key = extract_feature_llm_api_credentials(api_config, feature)
    if not provider or not model or (not api_key and llm_provider_requires_api_key(provider)):
        return None
    kwargs = merge_llm_factory_kwargs(
        api_config,
        provider,
        {"llm_provider": provider, "api_key": api_key, "base_url": base_url, "model": model},
    )
    tier = feature_service_tier(api_config, feature, provider)
    if tier:
        kwargs["service_tier"] = tier
    else:
        kwargs.pop("service_tier", None)
    return kwargs


__all__ = [
    "FLEX_SERVICE_TIER",
    "api_config_of",
    "extract_feature_llm_api_credentials",
    "feature_llm_route",
    "feature_service_tier",
    "feature_uses_dedicated_llm",
    "resolve_feature_llm_factory_kwargs",
]
