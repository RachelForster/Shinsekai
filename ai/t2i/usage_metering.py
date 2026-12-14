"""Report each picture a cloud image provider generates to the usage sink.

Local engines (ComfyUI, Stable Diffusion WebUI) cost nothing and are not wrapped.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from config.specs.t2i import get_t2i_provider_spec
from sdk.adapters.usage import USAGE_KIND_T2I, UsageEvent, current_usage_feature, report_usage
from sdk.logging import get_logger

logger = get_logger(__name__)

_METERED_ATTR = "_usage_metered"


def _host_of(base_url: Any) -> str:
    try:
        return (urlsplit(str(base_url or "")).hostname or "").lower()
    except ValueError:
        return ""


def meter_t2i_adapter(adapter: Any, provider: str) -> Any:
    """Make a cloud ``adapter.generate_image`` report usage; returns the same adapter."""
    spec = get_t2i_provider_spec(provider)
    if adapter is None or spec is None or not spec.is_cloud or getattr(adapter, _METERED_ATTR, False):
        return adapter
    original = getattr(adapter, "generate_image", None)
    if not callable(original):
        return adapter

    def metered_generate_image(*args: Any, **kwargs: Any) -> Any:
        result = original(*args, **kwargs)
        try:
            if result:
                images = len(result) if isinstance(result, (list, tuple)) else 1
                report_usage(
                    UsageEvent(
                        kind=USAGE_KIND_T2I,
                        provider=spec.id,
                        model=str(getattr(adapter, "model", "") or "").strip(),
                        feature=current_usage_feature("image"),
                        base_host=_host_of(getattr(adapter, "base_url", "")),
                        images=images,
                    )
                )
        except Exception:
            logger.debug("Image usage metering skipped for one request", exc_info=True)
        return result

    try:
        adapter.generate_image = metered_generate_image
        setattr(adapter, _METERED_ATTR, True)
    except Exception:
        logger.debug("Image adapter does not allow metering", exc_info=True)
    return adapter


__all__ = ["meter_t2i_adapter"]
