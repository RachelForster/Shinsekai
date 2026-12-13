"""Create the LLM adapter used for memory / knowledge extraction.

Honours the memory model slot ``llm_route_memory_*`` (own provider, key, model
and Flex switch); without its own provider it uses the main chat model.
"""

from __future__ import annotations

from typing import Any

from config.providers.llm_features import resolve_feature_llm_factory_kwargs

MEMORY_LLM_FEATURE = "memory"


def memory_llm_factory_kwargs(config_manager: Any) -> dict[str, Any] | None:
    """Return adapter kwargs for memory extraction, or ``None`` when unconfigured."""
    kwargs = resolve_feature_llm_factory_kwargs(config_manager, MEMORY_LLM_FEATURE)
    if kwargs is not None:
        return kwargs
    getter = getattr(config_manager, "get_llm_api_config", None)
    if not callable(getter):
        return None
    # Lightweight config sources (tests, plugin shims) only expose the main LLM.
    provider, model, base_url, api_key = getter()
    if not provider or not model or not api_key:
        return None
    base_kwargs = {"llm_provider": provider, "api_key": api_key, "base_url": base_url, "model": model}
    merged = getattr(config_manager, "merged_llm_factory_kwargs", None)
    return dict(merged(provider, base_kwargs)) if callable(merged) else base_kwargs


def create_configured_memory_adapter(config_manager: Any) -> Any:
    kwargs = memory_llm_factory_kwargs(config_manager)
    if kwargs is None:
        raise RuntimeError("LLM 配置不完整，请先设置供应商、模型和 API Key。")

    from ai.llm.llm_manager import LLMAdapterFactory

    return LLMAdapterFactory.create_adapter(**kwargs)


__all__ = ["MEMORY_LLM_FEATURE", "create_configured_memory_adapter", "memory_llm_factory_kwargs"]
