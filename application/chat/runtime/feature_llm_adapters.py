"""Per-feature LLM adapters for one chat session.

The main chat adapter is shared by every feature unless a secondary model serves
the feature (``ApiConfig.llm_secondary_models``) with its own provider or with a
Flex setting that differs from the main chat (``llm_main_flex``).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import logging
from typing import Any

from config.providers.llm_features import (
    FLEX_STANDARD_FALLBACK_KWARG,
    feature_uses_dedicated_llm,
    main_llm_tier_kwargs,
    resolve_feature_llm_factory_kwargs,
)
from sdk.adapters.usage import usage_feature
from sdk.messages import PLUGIN_PROMPT_SOURCE

logger = logging.getLogger(__name__)

# Only idle / plugin-initiated prompts ("nobody is talking") use the proactive model.
# Turns triggered by screen perception answer what is on screen, so they stay on the main chat model.
PROACTIVE_TURN_SOURCES: frozenset[str] = frozenset({PLUGIN_PROMPT_SOURCE})
PROACTIVE_ADAPTER_ATTR = "proactive_llm_adapter"


def with_main_service_tier(config: Any, kwargs: dict[str, Any]) -> dict[str, Any]:
    """Apply the main chat Flex switches (``llm_main_flex*``) to main adapter kwargs."""
    out = dict(kwargs)
    out.pop("service_tier", None)
    out.pop(FLEX_STANDARD_FALLBACK_KWARG, None)
    tier_kwargs = main_llm_tier_kwargs(config)
    if tier_kwargs:
        out.update(tier_kwargs)
        logger.info(
            "Main chat model uses a non-default service tier",
            extra={
                "event": "llm.main.service_tier",
                "service_tier": tier_kwargs["service_tier"],
                "standard_fallback": tier_kwargs[FLEX_STANDARD_FALLBACK_KWARG],
            },
        )
    return out


def create_feature_llm_adapter(config: Any, feature: str, *, factory: Any = None) -> Any | None:
    """Return a dedicated adapter for ``feature`` or ``None`` to reuse the main one."""
    if not feature_uses_dedicated_llm(config, feature):
        return None
    return create_isolated_feature_llm_adapter(config, feature, factory=factory)


def create_isolated_feature_llm_adapter(config: Any, feature: str, *, factory: Any = None) -> Any | None:
    """Return a new adapter for ``feature`` even when it could share the main chat's.

    For requests sent while the main chat adapter may be streaming on another thread:
    sharing it would swap out the request its cancel button stops. ``None`` when the
    route is incomplete or the adapter cannot be built; that may be passing, so a caller
    that keeps its adapter must not keep a ``None`` for good (see ``director_requests``).
    """
    kwargs = resolve_feature_llm_factory_kwargs(config, feature)
    if kwargs is None:
        # The resolver already logged ``llm.feature_route.incomplete`` for a slot
        # with its own provider; the caller falls back.
        return None
    if factory is None:
        from ai.llm.adapter_factory import LLMAdapterFactory

        factory = LLMAdapterFactory
    try:
        adapter = factory.create_adapter(**kwargs)
    except Exception:
        logger.exception(
            "Feature LLM adapter creation failed; the feature falls back or goes without it",
            extra={"event": "llm.feature_route.failed", "feature": feature},
        )
        return None
    logger.info(
        "Feature LLM route selected",
        extra={
            "event": "llm.feature_route.selected",
            "feature": feature,
            "provider": kwargs.get("llm_provider"),
            "model": kwargs.get("model"),
            "service_tier": kwargs.get("service_tier") or "",
        },
    )
    return adapter


def bind_feature_llm_adapters(config: Any, llm_manager: Any, *, factory: Any = None) -> None:
    """Attach compaction and proactive-turn adapters to a freshly built manager."""
    compact_adapter = create_feature_llm_adapter(config, "compact", factory=factory)
    compactor = getattr(llm_manager, "compact_manager", None)
    if compact_adapter is not None and hasattr(compactor, "llm_adapter"):
        compactor.llm_adapter = compact_adapter
    setattr(
        llm_manager,
        PROACTIVE_ADAPTER_ATTR,
        create_feature_llm_adapter(config, "proactive", factory=factory),
    )


@contextmanager
def turn_llm_adapter(llm_manager: Any, source: str) -> Iterator[None]:
    """Use the proactive adapter for host-initiated turns, then restore the main one."""
    if str(source or "") not in PROACTIVE_TURN_SOURCES:
        yield
        return
    adapter = getattr(llm_manager, PROACTIVE_ADAPTER_ATTR, None)
    # Usage is counted under "proactive" whichever model answers the turn.
    with usage_feature("proactive"):
        if adapter is None:
            yield
            return
        main_adapter = llm_manager.llm_adapter
        adapter.set_user_template(getattr(main_adapter, "user_template", ""))
        llm_manager.llm_adapter = adapter
        try:
            yield
        finally:
            llm_manager.llm_adapter = main_adapter


__all__ = [
    "PROACTIVE_TURN_SOURCES",
    "bind_feature_llm_adapters",
    "create_feature_llm_adapter",
    "create_isolated_feature_llm_adapter",
    "turn_llm_adapter",
    "with_main_service_tier",
]
