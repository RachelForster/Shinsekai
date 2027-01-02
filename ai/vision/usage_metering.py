"""Report the tokens a cloud image-understanding request consumed.

``ai.vision.adapters.cloud.CloudVisionAdapter`` hands every raw response here.
Usage is filed under the matching LLM provider (same models, same prices) with
kind ``vision``. A model served from this machine (Ollama) is skipped.
"""

from __future__ import annotations

from typing import Any

from ai.llm.usage_metering import usage_counts
from config.specs.vision import get_vision_provider_spec, is_remote_vision_provider
from sdk.adapters.usage import (
    USAGE_KIND_VISION,
    UsageEvent,
    current_usage_feature,
    is_loopback_host,
    report_usage,
    usage_host,
)
from sdk.logging import get_logger

logger = get_logger(__name__)


def report_vision_usage(adapter: Any, response: Any) -> None:
    """Never raises: metering must not break an image description."""
    try:
        provider = str(getattr(adapter, "provider", "") or "").strip().lower()
        host = usage_host(getattr(adapter, "base_url", ""))
        if not is_remote_vision_provider(provider) or is_loopback_host(host):
            return
        usage = getattr(response, "usage", None)
        if usage is None and isinstance(response, dict):
            usage = response.get("usage")
        counts = usage_counts(usage, base_host=host)
        if counts is None:
            return
        spec = get_vision_provider_spec(provider)
        report_usage(
            UsageEvent(
                kind=USAGE_KIND_VISION,
                provider=(spec.llm_provider if spec is not None else "") or provider,
                model=str(getattr(adapter, "model", "") or ""),
                feature=current_usage_feature("vision"),
                base_host=host,
                **counts,
            )
        )
    except Exception:
        logger.debug("Vision usage metering skipped for one request", exc_info=True)


__all__ = ["report_vision_usage"]
