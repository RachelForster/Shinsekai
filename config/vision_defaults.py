"""Built-in vision-provider defaults and shared provider credentials."""

from __future__ import annotations

from typing import Any

from config.llm_defaults import LLM_BASE_URLS, resolve_llm_base_url
from config.provider_specs import VISION_PROVIDER_SPECS, get_vision_provider_spec


VISION_PROVIDER_LLM_PROVIDER = {
    spec.id: spec.llm_provider for spec in VISION_PROVIDER_SPECS
}

VISION_BASE_URLS = {
    provider: LLM_BASE_URLS.get(llm_provider, "")
    for provider, llm_provider in VISION_PROVIDER_LLM_PROVIDER.items()
}

VISION_DEFAULT_MODELS = {
    spec.id: spec.default_model for spec in VISION_PROVIDER_SPECS
}

VISION_PROVIDERS_WITHOUT_API_KEY = frozenset(
    spec.id.lower() for spec in VISION_PROVIDER_SPECS if not spec.requires_api_key
)


def vision_llm_provider(provider: str) -> str:
    return VISION_PROVIDER_LLM_PROVIDER.get(str(provider or "").strip().lower(), "")


def resolve_vision_provider(api_config: Any) -> str:
    """An explicit vision choice wins; automatic mode follows the active LLM."""
    selected = (
        str(getattr(api_config, "vision_provider", "auto") or "auto").strip().lower()
    )
    if selected and selected != "auto":
        return selected
    llm_provider = str(getattr(api_config, "llm_provider", "") or "").strip().casefold()
    return next(
        (
            key
            for key, value in VISION_PROVIDER_LLM_PROVIDER.items()
            if value.casefold() == llm_provider
        ),
        "auto",
    )


def resolve_vision_model(api_config: Any, provider: str) -> str:
    """Keep a vision model override, otherwise inherit the provider's LLM model."""
    provider = str(provider or "").strip().lower()
    explicit = str(
        (getattr(api_config, "vision_model", {}) or {}).get(provider, "") or ""
    ).strip()
    if explicit:
        return explicit
    llm_provider = vision_llm_provider(provider)
    inherited = str(
        (getattr(api_config, "llm_model", {}) or {}).get(llm_provider, "") or ""
    ).strip()
    return inherited or VISION_DEFAULT_MODELS.get(provider, "")


def resolve_vision_api_key(api_config: Any, provider: str) -> str:
    """Return the key owned by the corresponding LLM provider."""

    llm_provider = vision_llm_provider(provider)
    if not llm_provider:
        return ""
    try:
        return str(
            (getattr(api_config, "llm_api_key", {}) or {}).get(llm_provider, "") or ""
        ).strip()
    except (AttributeError, TypeError):
        return ""


def resolve_vision_base_url(api_config: Any, provider: str) -> str:
    """Return the URL owned by the corresponding LLM provider."""

    return resolve_llm_base_url(api_config, vision_llm_provider(provider))


def vision_provider_requires_api_key(provider: str) -> bool:
    spec = get_vision_provider_spec(provider)
    if spec is not None:
        return spec.requires_api_key
    provider_key = str(provider or "").strip().lower()
    return provider_key not in VISION_PROVIDERS_WITHOUT_API_KEY


__all__ = [
    "VISION_BASE_URLS",
    "VISION_DEFAULT_MODELS",
    "VISION_PROVIDER_LLM_PROVIDER",
    "VISION_PROVIDERS_WITHOUT_API_KEY",
    "resolve_vision_api_key",
    "resolve_vision_base_url",
    "resolve_vision_provider",
    "resolve_vision_model",
    "vision_llm_provider",
    "vision_provider_requires_api_key",
]
