"""Resolve which LLM (provider, model, credentials, tier) each AI feature uses.

A feature slot either follows the main chat model (empty provider) or names its
own provider with its own endpoint, key and model; slot credentials are never
borrowed from the main model. Flex (``service_tier="flex"``) is switched per
slot, and for the main chat via ``llm_main_flex``; it only applies on providers
whose spec supports it (see ``config/specs/llm.py``) and is ignored elsewhere.
"""

from __future__ import annotations

from typing import Any

from config.models.llm_routing import LLM_FEATURE_IDS, llm_route_field
from config.providers.llm import (
    extract_llm_api_credentials,
    llm_provider_requires_api_key,
    merge_llm_factory_kwargs,
)
from config.specs import get_llm_provider_spec
from sdk.adapters.storage import ReadableDocument
from sdk.logging import get_logger

logger = get_logger(__name__)

FLEX_SERVICE_TIER = "flex"
FLEX_STANDARD_FALLBACK_KWARG = "flex_standard_fallback"
"""Adapter kwarg: after Flex capacity retries fail, send once at the standard price."""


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


def _flag(api_config: Any, name: str) -> bool:
    return getattr(api_config, name, False) is True


def flex_service_tier(provider: str, enabled: bool) -> str | None:
    """Return ``"flex"`` when ``enabled`` and ``provider`` supports the Flex tier."""
    if not enabled:
        return None
    spec = get_llm_provider_spec(provider)
    if spec is None or not spec.supports_flex_service_tier:
        return None
    return FLEX_SERVICE_TIER


def main_llm_service_tier(source: Any) -> str | None:
    """Service tier of the main chat model (``llm_main_flex``)."""
    api_config = api_config_of(source)
    if api_config is None:
        return None
    provider = extract_llm_api_credentials(api_config)[0]
    return flex_service_tier(provider, _flag(api_config, "llm_main_flex"))


def main_llm_tier_kwargs(source: Any) -> dict[str, Any]:
    """Tier kwargs of the main chat adapter: ``service_tier`` and the standard-price fallback switch."""
    api_config = api_config_of(source)
    tier = main_llm_service_tier(api_config)
    if not tier:
        return {}
    return {
        "service_tier": tier,
        FLEX_STANDARD_FALLBACK_KWARG: _flag(api_config, "llm_main_flex_standard_fallback"),
    }


def feature_follows_main(api_config: Any, feature: str) -> bool:
    """True when ``feature`` has no provider of its own and uses the main chat model."""
    return not _text_field(api_config, llm_route_field(feature, "provider"))


def extract_feature_llm_api_credentials(api_config: Any, feature: str) -> tuple[str, str, str, str]:
    """Return ``(provider, model, base_url, api_key)`` for ``feature``."""
    if feature not in LLM_FEATURE_IDS or feature_follows_main(api_config, feature):
        return extract_llm_api_credentials(api_config)
    provider = _text_field(api_config, llm_route_field(feature, "provider"))
    spec = get_llm_provider_spec(provider)
    # Providers without ``default_models`` (e.g. Ollama) still have a usable
    # default: their placeholder model.
    default_model = ""
    if spec is not None:
        default_model = spec.default_models[0] if spec.default_models else spec.effective_placeholder_model
    default_url = spec.default_base_url if spec is not None else ""
    return (
        provider,
        _text_field(api_config, llm_route_field(feature, "model")) or default_model,
        _text_field(api_config, llm_route_field(feature, "base_url")) or default_url,
        _text_field(api_config, llm_route_field(feature, "api_key")),
    )


def _requires_api_key(api_config: Any, feature: str, provider: str) -> bool:
    if feature_follows_main(api_config, feature):
        return llm_provider_requires_api_key(provider)
    # Plugin LLMs have no built-in spec; they validate their own settings.
    spec = get_llm_provider_spec(provider)
    return spec.requires_api_key if spec is not None else False


def feature_service_tier(api_config: Any, feature: str, provider: str) -> str | None:
    """Return ``"flex"`` when the slot's own Flex switch applies on ``provider``."""
    if api_config is None or feature not in LLM_FEATURE_IDS:
        return None
    return flex_service_tier(provider, _flag(api_config, llm_route_field(feature, "flex")))


def feature_tier_kwargs(api_config: Any, feature: str, provider: str) -> dict[str, Any]:
    """Tier kwargs of ``feature``'s adapter (empty when Flex does not apply)."""
    tier = feature_service_tier(api_config, feature, provider)
    if not tier:
        return {}
    return {
        "service_tier": tier,
        FLEX_STANDARD_FALLBACK_KWARG: _flag(api_config, llm_route_field(feature, "flex_standard_fallback")),
    }


def feature_uses_dedicated_llm(source: Any, feature: str) -> bool:
    """True when ``feature`` cannot simply reuse the main chat adapter."""
    api_config = api_config_of(source)
    if api_config is None or feature not in LLM_FEATURE_IDS:
        return False
    if not feature_follows_main(api_config, feature):
        return True
    main_provider = extract_llm_api_credentials(api_config)[0]
    return feature_tier_kwargs(api_config, feature, main_provider) != main_llm_tier_kwargs(api_config)


def resolve_feature_llm_factory_kwargs(source: Any, feature: str) -> dict[str, Any] | None:
    """Build adapter factory kwargs for ``feature``; ``None`` when its config is incomplete."""
    api_config = api_config_of(source)
    if api_config is None:
        return None
    provider, model, base_url, api_key = extract_feature_llm_api_credentials(api_config, feature)
    if not provider or not model or (not api_key and _requires_api_key(api_config, feature, provider)):
        if feature in LLM_FEATURE_IDS and not feature_follows_main(api_config, feature):
            # Every caller then falls back to the main chat model; say so once, here.
            logger.warning(
                "Feature LLM route is incomplete; falling back to the main chat model",
                extra={"event": "llm.feature_route.incomplete", "feature": feature, "provider": provider},
            )
        return None
    kwargs: dict[str, Any] = {"llm_provider": provider, "api_key": api_key, "base_url": base_url, "model": model}
    if feature_follows_main(api_config, feature):
        # Same model as the main chat, so keep its adapter extras (thinking options etc.).
        kwargs = merge_llm_factory_kwargs(api_config, provider, kwargs)
    kwargs.pop("service_tier", None)
    kwargs.pop(FLEX_STANDARD_FALLBACK_KWARG, None)
    kwargs.update(feature_tier_kwargs(api_config, feature, provider))
    return kwargs


__all__ = [
    "FLEX_SERVICE_TIER",
    "FLEX_STANDARD_FALLBACK_KWARG",
    "api_config_of",
    "extract_feature_llm_api_credentials",
    "feature_follows_main",
    "feature_service_tier",
    "feature_tier_kwargs",
    "feature_uses_dedicated_llm",
    "flex_service_tier",
    "main_llm_service_tier",
    "main_llm_tier_kwargs",
    "resolve_feature_llm_factory_kwargs",
]
