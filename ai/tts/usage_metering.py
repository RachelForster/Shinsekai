"""Report the billed text length of each cloud speech request to the usage sink.

Cloud speech is billed per character of input text. Local engines cost nothing
and are not wrapped.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from config.specs.tts import get_tts_provider_spec
from sdk.adapters.usage import USAGE_KIND_TTS, UsageEvent, current_usage_feature, report_usage
from sdk.logging import get_logger

logger = get_logger(__name__)

_METERED_ATTR = "_usage_metered"
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "0.0.0.0"})  # noqa: S104


def _host_of(base_url: Any) -> str:
    try:
        return (urlsplit(str(base_url or "")).hostname or "").lower()
    except ValueError:
        return ""


def meter_tts_adapter(adapter: Any, provider: str) -> Any:
    """Make a cloud ``adapter.generate_speech`` report usage; returns the same adapter."""
    spec = get_tts_provider_spec(provider)
    if adapter is None or spec is None or not spec.is_backend_cloud or getattr(adapter, _METERED_ATTR, False):
        return adapter
    original = getattr(adapter, "generate_speech", None)
    if not callable(original):
        return adapter

    def metered_generate_speech(text: Any, *args: Any, **kwargs: Any) -> Any:
        result = original(text, *args, **kwargs)
        try:
            host = _host_of(getattr(adapter, "base_url", ""))
            characters = len(str(text or "").strip())
            if result and characters and host not in _LOOPBACK_HOSTS:
                model = str(kwargs.get("model") or getattr(adapter, "model", "") or "").strip()
                report_usage(
                    UsageEvent(
                        kind=USAGE_KIND_TTS,
                        provider=spec.id,
                        model=model,
                        feature=current_usage_feature("speech"),
                        base_host=host,
                        characters=characters,
                    )
                )
        except Exception:
            logger.debug("Speech usage metering skipped for one request", exc_info=True)
        return result

    try:
        adapter.generate_speech = metered_generate_speech
        setattr(adapter, _METERED_ATTR, True)
    except Exception:
        logger.debug("Speech adapter does not allow metering", exc_info=True)
    return adapter


__all__ = ["meter_tts_adapter"]
