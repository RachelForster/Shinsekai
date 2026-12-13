"""Built-in cloud TTS provider defaults, migration helpers, and LLM credential reuse."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from config.providers.tts_server import (
    is_loopback_tts_url,
    normalize_tts_provider,
    resolve_legacy_fish_audio_provider,
    resolve_legacy_openai_speech_provider,
)
from config.specs import TTS_PROVIDER_SPECS, get_tts_provider_spec

_BACKEND_CLOUD_TTS_SPECS = tuple(
    spec for spec in TTS_PROVIDER_SPECS if spec.is_backend_cloud
)

MANAGED_CLOUD_TTS_PROVIDERS: frozenset[str] = frozenset(
    spec.id for spec in _BACKEND_CLOUD_TTS_SPECS if spec.is_managed_cloud
)

CLOUD_TTS_PROVIDERS: frozenset[str] = frozenset(
    spec.id for spec in _BACKEND_CLOUD_TTS_SPECS
)

TTS_PROVIDER_LLM_ALIASES: dict[str, tuple[str, ...]] = {
    spec.id: spec.llm_key_aliases
    for spec in _BACKEND_CLOUD_TTS_SPECS
    if spec.llm_key_aliases
}

TTS_CLOUD_BASE_URL_INHERITABLE: frozenset[str] = frozenset(
    spec.id for spec in _BACKEND_CLOUD_TTS_SPECS if spec.inherits_llm_base_url
)

TTS_CLOUD_DEFAULT_BASE_URLS: dict[str, str] = {
    spec.id: spec.default_cloud_base_url
    for spec in _BACKEND_CLOUD_TTS_SPECS
    if spec.default_cloud_base_url
}

TTS_CLOUD_DEFAULT_MODELS: dict[str, str] = {
    spec.id: spec.default_model
    for spec in _BACKEND_CLOUD_TTS_SPECS
    if spec.default_model
}


def is_cloud_tts_provider(provider: str | None) -> bool:
    """Return True when ``provider`` is a built-in cloud TTS adapter slug."""
    return normalize_tts_provider(provider) in CLOUD_TTS_PROVIDERS


def is_managed_cloud_tts_provider(provider: str | None) -> bool:
    """Return True for curated cloud TTS providers enforcing explicit API/URL validation."""
    return normalize_tts_provider(provider) in MANAGED_CLOUD_TTS_PROVIDERS


def has_alternate_cloud_tts_credentials(api_config: Any, provider: str | None) -> bool:
    """Return True when every alternate credential field the provider declares (e.g. App ID + Access Key) is set."""
    spec = get_tts_provider_spec(normalize_tts_provider(provider))
    if spec is None or not spec.alternate_credential_fields:
        return False
    _slug, extra = _resolve_effective_slug_and_extra(api_config, provider)
    return all(str(extra.get(field) or "").strip() for field in spec.alternate_credential_fields)


def cloud_tts_requires_api_key(
    api_config: Any,
    provider: str | None,
    *,
    base_url: str | None = None,
) -> bool:
    """Return True when the managed cloud TTS provider requires an API key."""
    slug = normalize_tts_provider(provider)
    spec = get_tts_provider_spec(slug)
    if spec is None or not spec.is_managed_cloud:
        return False
    if has_alternate_cloud_tts_credentials(api_config, slug):
        return False
    if spec.allow_loopback_without_api_key:
        resolved_url = (
            str(base_url).strip()
            if base_url is not None
            else resolve_cloud_tts_base_url(api_config, slug)
        )
        return not is_loopback_tts_url(resolved_url or spec.default_cloud_base_url)
    return True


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


def resolve_tts_llm_api_key(api_config: Any, provider: str | None) -> str:
    """Resolve an API key from matching ``api_config.llm_api_key`` entries."""
    slug = normalize_tts_provider(provider)
    aliases = TTS_PROVIDER_LLM_ALIASES.get(slug, ())
    if not aliases:
        return ""
    try:
        llm_keys = getattr(api_config, "llm_api_key", None)
    except (AttributeError, TypeError):
        return ""
    return _lookup_alias_value(llm_keys, aliases)


def resolve_tts_llm_base_url(api_config: Any, provider: str | None) -> str:
    """Resolve a reusable LLM base URL for OpenAI-compatible cloud TTS providers."""
    slug = normalize_tts_provider(provider)
    if slug not in TTS_CLOUD_BASE_URL_INHERITABLE:
        return ""
    aliases = TTS_PROVIDER_LLM_ALIASES.get(slug, ())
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


def _lookup_extra_bucket(api_config: Any, slug: str) -> Mapping[str, Any]:
    try:
        extra_map = getattr(api_config, "tts_extra_configs", None)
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


def _resolve_effective_slug_and_extra(
    api_config: Any,
    provider: str | None,
) -> tuple[str, dict[str, Any]]:
    raw = str(provider or "").strip().lower()
    if raw == "fish-audio-s2-pro":
        legacy_extra = _lookup_extra_bucket(api_config, "fish-audio-s2-pro")
        slug = resolve_legacy_fish_audio_provider(legacy_extra)
        merged = dict(legacy_extra)
        merged.update(_lookup_extra_bucket(api_config, slug))
        return slug, merged
    if raw == "openai-speech":
        legacy_extra = _lookup_extra_bucket(api_config, "openai-speech")
        slug = resolve_legacy_openai_speech_provider(legacy_extra)
        merged = dict(legacy_extra)
        merged.update(_lookup_extra_bucket(api_config, slug))
        return slug, merged

    slug = normalize_tts_provider(provider)
    merged = dict(_lookup_extra_bucket(api_config, slug))
    if slug in {"fish-audio-cloud", "fish-audio-gguf", "fish-audio-local"} and not merged:
        legacy_fish = _lookup_extra_bucket(api_config, "fish-audio-s2-pro")
        if legacy_fish:
            merged = dict(legacy_fish)
    if slug in {"siliconflow-tts", "openai-tts"} and not merged:
        legacy_openai = _lookup_extra_bucket(api_config, "openai-speech")
        if legacy_openai:
            merged = dict(legacy_openai)
    return slug, merged


def _apply_legacy_extra_aliases(extra: dict[str, Any]) -> dict[str, Any]:
    out = dict(extra)
    if not str(out.get("base_url") or "").strip() and str(out.get("base_api_url") or "").strip():
        out["base_url"] = str(out["base_api_url"]).strip()
    if not str(out.get("voice") or "").strip() and str(out.get("default_voice_id") or "").strip():
        out["voice"] = str(out["default_voice_id"]).strip()
    return out


def _reuse_llm_key_enabled(extra: Mapping[str, Any]) -> bool:
    raw_reuse = extra.get("reuse_llm_key")
    return True if raw_reuse is None else bool(raw_reuse)


def resolve_cloud_tts_api_key(api_config: Any, provider: str | None) -> str:
    """Resolve the effective API key for a cloud TTS provider (explicit or inherited)."""
    slug, extra = _resolve_effective_slug_and_extra(api_config, provider)
    if slug not in CLOUD_TTS_PROVIDERS:
        return ""
    explicit_key = str(extra.get("api_key") or "").strip()
    if explicit_key:
        return explicit_key
    if not _reuse_llm_key_enabled(extra):
        return ""
    return resolve_tts_llm_api_key(api_config, slug)


def resolve_cloud_tts_base_url(api_config: Any, provider: str | None) -> str:
    """Resolve the effective base URL for a cloud TTS provider (explicit, inherited, or default)."""
    slug, extra = _resolve_effective_slug_and_extra(api_config, provider)
    if slug not in CLOUD_TTS_PROVIDERS:
        return ""
    normalized_extra = _apply_legacy_extra_aliases(extra)
    explicit_url = str(normalized_extra.get("base_url") or "").strip()
    if explicit_url:
        return explicit_url
    inherited_url = (
        resolve_tts_llm_base_url(api_config, slug)
        if _reuse_llm_key_enabled(normalized_extra)
        else ""
    )
    default_url = TTS_CLOUD_DEFAULT_BASE_URLS.get(slug, "")
    return inherited_url or default_url


def merge_tts_factory_kwargs(
    api_config: Any,
    adapter_name: str | None,
    base_kwargs: Mapping[str, Any],
) -> dict[str, Any]:
    """Merge per-provider extra TTS config and optional LLM credential reuse."""
    slug, raw_extra = _resolve_effective_slug_and_extra(api_config, adapter_name)
    extra = _apply_legacy_extra_aliases(raw_extra)

    if slug in CLOUD_TTS_PROVIDERS:
        out: dict[str, Any] = dict(extra)
        reuse_llm_key = _reuse_llm_key_enabled(out)
        if not str(out.get("api_key") or "").strip() and reuse_llm_key:
            inherited_key = resolve_tts_llm_api_key(api_config, slug)
            if inherited_key:
                out["api_key"] = inherited_key
        if not str(out.get("base_url") or "").strip():
            inherited_url = (
                resolve_tts_llm_base_url(api_config, slug) if reuse_llm_key else ""
            )
            default_url = TTS_CLOUD_DEFAULT_BASE_URLS.get(slug, "")
            resolved_url = inherited_url or default_url
            if resolved_url:
                out["base_url"] = resolved_url
        return out

    out = dict(base_kwargs)
    if extra:
        out.update(extra)
    return out


__all__ = [
    "CLOUD_TTS_PROVIDERS",
    "MANAGED_CLOUD_TTS_PROVIDERS",
    "TTS_CLOUD_BASE_URL_INHERITABLE",
    "TTS_CLOUD_DEFAULT_BASE_URLS",
    "TTS_CLOUD_DEFAULT_MODELS",
    "TTS_PROVIDER_LLM_ALIASES",
    "cloud_tts_requires_api_key",
    "is_cloud_tts_provider",
    "is_managed_cloud_tts_provider",
    "merge_tts_factory_kwargs",
    "resolve_cloud_tts_api_key",
    "resolve_cloud_tts_base_url",
    "resolve_tts_llm_api_key",
    "resolve_tts_llm_base_url",
]
