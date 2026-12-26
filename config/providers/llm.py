"""Built-in LLM provider defaults used by configuration surfaces."""

from collections.abc import Mapping
from typing import Any

from config.specs import LLM_PROVIDER_SPECS, get_llm_provider_spec
from sdk.adapters.storage import ReadableDocument

# Map built-in LLM providers to their default base URLs and suggested models.
LLM_BASE_URLS = {
    spec.id: spec.default_base_url for spec in LLM_PROVIDER_SPECS
}

LLM_MODELS = {
    spec.id: list(spec.default_models) for spec in LLM_PROVIDER_SPECS
}

DASHSCOPE_PROVIDER_KEYWORDS = ("通义", "qwen", "dashscope")
LLM_UNSUPPORTED_PARAM_MARKERS = (
    "unsupported",
    "unrecognized",
    "unknown",
    "not support",
    "not allowed",
    "not permitted",
    "extra_forbidden",
    "invalid parameter",
    "不支持",
    "未知参数",
)
# "Could not finish the message because max_tokens or model output limit was reached."
LLM_OUTPUT_LIMIT_REACHED_MARKERS = ("output limit was reached",)
LLM_MAX_TOKENS_UPPER_BOUND_MARKERS = (
    "cannot be greater than",
    "must not be greater than",
    "cannot exceed",
    "at most",
    "maximum",
    "less than",
    "<= ",
)
LLM_MAX_TOKENS_LOWER_BOUND_MARKERS = (
    "must be greater than",
    "must be at least",
    "greater than or equal",
    "at least",
    "minimum",
    "too small",
    "过小",
    "不能小于",
)
LLM_PROVIDERS_WITHOUT_API_KEY = frozenset(
    spec.id.lower() for spec in LLM_PROVIDER_SPECS if not spec.requires_api_key
)


def llm_provider_requires_api_key(provider: str) -> bool:
    """Return True unless the active provider can operate without an API key."""
    spec = get_llm_provider_spec(provider)
    if spec is not None:
        return spec.requires_api_key
    provider_key = str(provider or "").strip().lower()
    return provider_key not in LLM_PROVIDERS_WITHOUT_API_KEY


def resolve_llm_base_url(api_config: Any, provider: str) -> str:
    """Resolve a provider URL from the per-provider map with legacy fallback."""

    provider_key = str(provider or "").strip()
    if not provider_key:
        return ""
    try:
        mapped = str(
            (getattr(api_config, "llm_base_urls", {}) or {}).get(provider_key, "")
            or ""
        ).strip()
        if mapped:
            return mapped
        active_provider = str(getattr(api_config, "llm_provider", "") or "").strip()
        if active_provider == provider_key:
            legacy = str(getattr(api_config, "llm_base_url", "") or "").strip()
            if legacy:
                return legacy
    except (AttributeError, TypeError):
        pass
    return str(LLM_BASE_URLS.get(provider_key, "") or "").strip()


def extract_llm_api_credentials(api_config: Any) -> tuple[str, str, str, str]:
    """Extract ``(provider, model, base_url, api_key)`` from an ``ApiConfig`` snapshot."""
    llm_provider = str(getattr(api_config, "llm_provider", "") or "")
    llm_api_keys = getattr(api_config, "llm_api_key", None) or {}
    llm_models = getattr(api_config, "llm_model", None) or {}
    api_key = str(llm_api_keys.get(llm_provider, "") or "")
    model = str(llm_models.get(llm_provider, "") or "")
    base_url = resolve_llm_base_url(api_config, llm_provider)
    return llm_provider, model, base_url, api_key


def merge_llm_factory_kwargs(
    api_config: Any,
    llm_provider: str,
    base_kwargs: Mapping[str, Any],
) -> dict[str, Any]:
    """Merge adapter extra kwargs for ``llm_provider`` over ``base_kwargs``."""
    out = dict(base_kwargs)
    extra_map = getattr(api_config, "llm_extra_configs", None) or {}
    provider_key = str(llm_provider or "").strip()
    extra = extra_map.get(provider_key, {}) or {}
    if isinstance(extra, Mapping):
        out.update(extra)
    return out


def resolve_llm_api_credentials(source: Any) -> tuple[str, str, str, str]:
    """Read ``(provider, model, base_url, api_key)`` from a doc port, ApiConfig, or ConfigManager."""
    if isinstance(source, ReadableDocument):
        return extract_llm_api_credentials(source.get())
    getter = getattr(source, "get_llm_api_config", None)
    if callable(getter):
        return getter()
    return extract_llm_api_credentials(source)


def resolve_llm_factory_kwargs(
    source: Any,
    llm_provider: str,
    base_kwargs: Mapping[str, Any],
) -> dict[str, Any]:
    """Resolve merged LLM adapter kwargs from a doc port, ApiConfig, or ConfigManager."""
    if isinstance(source, ReadableDocument):
        return merge_llm_factory_kwargs(source.get(), llm_provider, base_kwargs)
    merger = getattr(source, "merged_llm_factory_kwargs", None)
    if callable(merger):
        return merger(llm_provider, dict(base_kwargs))
    return merge_llm_factory_kwargs(source, llm_provider, base_kwargs)
