"""Built-in cloud T2I provider defaults and LLM credential reuse helpers."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

CLOUD_T2I_PROVIDERS: frozenset[str] = frozenset(
    {"openai", "gemini", "siliconflow", "doubao", "minimax"}
)

T2I_PROVIDER_LLM_ALIASES: dict[str, tuple[str, ...]] = {
    "openai": ("ChatGPT", "OpenAI"),
    "gemini": ("Gemini",),
    "siliconflow": ("硅基流动", "SiliconFlow"),
    "doubao": ("豆包", "Doubao"),
    "minimax": ("MiniMax",),
}

# Gemini's LLM base URL defaults to /v1beta/openai for Chat Completions, whereas
# native Gemini image generation/editing calls /v1beta/models/* directly.
T2I_CLOUD_BASE_URL_INHERITABLE: frozenset[str] = frozenset(
    {"openai", "siliconflow", "doubao"}
)

T2I_CLOUD_DEFAULT_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com",
    "siliconflow": "https://api.siliconflow.cn/v1",
    "doubao": "https://ark.cn-beijing.volces.com/api/v3",
    "minimax": "https://api.minimaxi.com/v1",
}

T2I_CLOUD_DEFAULT_MODELS: dict[str, str] = {
    "openai": "gpt-image-1",
    "gemini": "gemini-2.5-flash-image",
    "siliconflow": "Qwen/Qwen-Image",
    "doubao": "doubao-seedream-4-5-251128",
    "minimax": "image-01",
}


def is_cloud_t2i_provider(provider: str) -> bool:
    """Return True when ``provider`` is a built-in cloud T2I adapter slug."""
    return str(provider or "").strip().lower() in CLOUD_T2I_PROVIDERS


def _lookup_alias_value(mapping: Any, aliases: tuple[str, ...]) -> str:
    if not isinstance(mapping, Mapping) or not aliases:
        return ""
    for alias in aliases:
        value = str(mapping.get(alias, "") or "").strip()
        if value:
            return value
    lowered = {alias.casefold() for alias in aliases}
    for key, raw_value in mapping.items():
        if str(key or "").strip().casefold() in lowered:
            value = str(raw_value or "").strip()
            if value:
                return value
    return ""


def resolve_t2i_llm_api_key(api_config: Any, provider: str) -> str:
    """Resolve an API key from matching ``api_config.llm_api_key`` entries."""
    slug = str(provider or "").strip().lower()
    aliases = T2I_PROVIDER_LLM_ALIASES.get(slug, ())
    if not aliases:
        return ""
    try:
        llm_keys = getattr(api_config, "llm_api_key", None)
    except (AttributeError, TypeError):
        return ""
    return _lookup_alias_value(llm_keys, aliases)


def resolve_t2i_llm_base_url(api_config: Any, provider: str) -> str:
    """Resolve a reusable LLM base URL for compatible cloud T2I providers."""
    slug = str(provider or "").strip().lower()
    if slug not in T2I_CLOUD_BASE_URL_INHERITABLE:
        return ""
    aliases = T2I_PROVIDER_LLM_ALIASES.get(slug, ())
    if not aliases:
        return ""
    try:
        llm_urls = getattr(api_config, "llm_base_urls", None)
        mapped = _lookup_alias_value(llm_urls, aliases)
        if mapped:
            return mapped
        active_provider = str(getattr(api_config, "llm_provider", "") or "").strip()
        if active_provider and active_provider.casefold() in {
            alias.casefold() for alias in aliases
        }:
            return str(getattr(api_config, "llm_base_url", "") or "").strip()
    except (AttributeError, TypeError):
        return ""
    return ""


def _resolve_t2i_extra(api_config: Any, slug: str) -> Mapping[str, Any]:
    try:
        extra_map = getattr(api_config, "t2i_extra_configs", None)
    except (AttributeError, TypeError):
        return {}
    if not isinstance(extra_map, Mapping):
        return {}
    direct = extra_map.get(slug)
    if isinstance(direct, Mapping):
        return direct
    for key, value in extra_map.items():
        if str(key or "").strip().lower() == slug and isinstance(value, Mapping):
            return value
    return {}


def _reuse_llm_key_enabled(extra: Mapping[str, Any]) -> bool:
    raw_reuse = extra.get("reuse_llm_key")
    return True if raw_reuse is None else bool(raw_reuse)


def resolve_cloud_t2i_api_key(api_config: Any, provider: str) -> str:
    """Resolve the effective API key for a cloud T2I provider (explicit or inherited)."""
    slug = str(provider or "").strip().lower()
    if not is_cloud_t2i_provider(slug):
        return ""
    extra = _resolve_t2i_extra(api_config, slug)
    explicit_key = str(extra.get("api_key") or "").strip()
    if explicit_key:
        return explicit_key
    if not _reuse_llm_key_enabled(extra):
        return ""
    return resolve_t2i_llm_api_key(api_config, slug)


def resolve_cloud_t2i_base_url(api_config: Any, provider: str) -> str:
    """Resolve the effective base URL for a cloud T2I provider (explicit, inherited, or default)."""
    slug = str(provider or "").strip().lower()
    if not is_cloud_t2i_provider(slug):
        return ""
    extra = _resolve_t2i_extra(api_config, slug)
    explicit_url = str(extra.get("base_url") or "").strip()
    if explicit_url:
        return explicit_url
    inherited_url = (
        resolve_t2i_llm_base_url(api_config, slug)
        if _reuse_llm_key_enabled(extra)
        else ""
    )
    default_url = T2I_CLOUD_DEFAULT_BASE_URLS.get(slug, "")
    return inherited_url or default_url


def merge_t2i_factory_kwargs(
    api_config: Any,
    adapter_name: str,
    base_kwargs: Mapping[str, Any],
) -> dict[str, Any]:
    """Merge per-provider extra T2I config and optional LLM credential reuse."""
    slug = str(adapter_name or "").strip().lower()
    out = dict(base_kwargs)
    extra = _resolve_t2i_extra(api_config, slug)
    if extra:
        out.update(extra)

    if not is_cloud_t2i_provider(slug):
        return out

    reuse_llm_key = _reuse_llm_key_enabled(out)
    if not str(out.get("api_key") or "").strip() and reuse_llm_key:
        inherited_key = resolve_t2i_llm_api_key(api_config, slug)
        if inherited_key:
            out["api_key"] = inherited_key

    if not str(out.get("base_url") or "").strip():
        inherited_url = (
            resolve_t2i_llm_base_url(api_config, slug) if reuse_llm_key else ""
        )
        default_url = T2I_CLOUD_DEFAULT_BASE_URLS.get(slug, "")
        resolved_url = inherited_url or default_url
        if resolved_url:
            out["base_url"] = resolved_url

    return out


__all__ = [
    "CLOUD_T2I_PROVIDERS",
    "T2I_CLOUD_BASE_URL_INHERITABLE",
    "T2I_CLOUD_DEFAULT_BASE_URLS",
    "T2I_CLOUD_DEFAULT_MODELS",
    "T2I_PROVIDER_LLM_ALIASES",
    "is_cloud_t2i_provider",
    "merge_t2i_factory_kwargs",
    "resolve_cloud_t2i_api_key",
    "resolve_cloud_t2i_base_url",
    "resolve_t2i_llm_api_key",
    "resolve_t2i_llm_base_url",
]
