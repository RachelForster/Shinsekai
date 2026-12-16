"""Send OpenAI-compatible requests on a non-default processing tier (e.g. Flex).

Flex is cheaper but may be refused when capacity is short. The rules here never
bill a request twice and never silently switch to the standard price:

* 400/422 explicitly refusing ``service_tier`` / tier — the model does not
  support the tier: the request was not processed, so it is sent once without
  the tier and the caller stops sending it (``tier_supported=False``).
* 404 refusing a tier endpoint (for example OpenRouter routing fluctuation) —
  sent once without the tier for this request without permanently disabling it
  for future requests (``tier_supported=True``).
* Flex capacity exhausted, so the request was not processed — OpenAI answers
  429 "Resource Unavailable"; Gemini answers 503 "at capacity" (``UNAVAILABLE``).
  Ordinary 429 quota/rate limits (including Gemini ``RESOURCE_EXHAUSTED``) are
  NOT treated as Flex capacity exhaustion. Retries honour ``Retry-After`` and
  are cancellable via ``cancel_event``. When every attempt fails it either raises
  :data:`FLEX_CAPACITY_EXHAUSTED_ERROR_CODE` or, only if the user enabled the
  standard-price fallback, is sent once more on the standard tier.
* Anything else (timeouts, disconnects, other 5xx, ordinary rate limits) is
  re-raised and never resent, because the provider may already have produced a
  billed completion.

Long-queueing tiers such as Flex get :data:`FLEX_REQUEST_TIMEOUT_SECONDS` per
request instead of forcing a long timeout onto all tiers.
"""

from __future__ import annotations

from collections.abc import Callable
import re
import threading
import time
from typing import Any

from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)

FLEX_CAPACITY_EXHAUSTED_ERROR_CODE = "llm_flex_capacity_exhausted"
FLEX_CAPACITY_RETRY_DELAYS: tuple[float, ...] = (2.0, 5.0)
"""Backoff before each Flex retry (three attempts in total)."""
MAX_RETRY_AFTER_SECONDS = 20.0
FLEX_REQUEST_TIMEOUT_SECONDS = 900.0
"""Client timeout for Flex requests (OpenAI and Google recommend 10-15 minutes)."""

_TIER_TIMEOUT_SECONDS: dict[str, float] = {
    "flex": FLEX_REQUEST_TIMEOUT_SECONDS,
}

_CAPACITY_429_MARKERS = ("resource unavailable", "at capacity")
_QUOTA_OR_RATE_LIMIT_MARKERS = (
    "quota",
    "rate limit",
    "rate_limit",
    "requests per minute",
    "tokens per minute",
    "billing",
    "insufficient_quota",
    "resource_exhausted",
    "resource exhausted",
)
_CAPACITY_503_MARKERS = ("capacity", "unavailable", "overloaded")
_UNSUPPORTED_PARAM_HINTS = (
    "unsupported",
    "not support",
    "unknown parameter",
    "unrecognized",
    "invalid",
    "not allowed",
    "not available",
)
_UNSUPPORTED_404_HINTS = ("endpoint", "unsupported", "not support", "not available")


def service_tier_timeout_seconds(tier: str | None) -> float | None:
    """Return the per-request timeout override for ``tier``, or ``None`` for SDK default."""
    return _TIER_TIMEOUT_SECONDS.get(str(tier or "").strip().casefold())


def _contains_word(text: str, word: str) -> bool:
    if not word:
        return False
    return bool(re.search(rf"\b{re.escape(word)}\b", text))


def _status_code(exc: BaseException) -> int | None:
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(getattr(exc, "response", None), "status_code", None)
    return status if isinstance(status, int) else None


def service_tier_rejection(
    exc: BaseException,
    *,
    provider: str = "",
    tier: str = "flex",
) -> str | None:
    """Classify a tier rejection as ``"unsupported"``, ``"unsupported_transient"``, ``"unavailable"`` or ``None``."""
    del provider
    status = _status_code(exc)
    detail = f"{exc} {getattr(exc, 'body', '') or ''}".casefold()
    tier_lower = str(tier or "").strip().casefold()
    mentions_param = "service_tier" in detail or "service tier" in detail
    mentions_tier = _contains_word(detail, tier_lower)
    if status in (400, 422) and (
        mentions_param or (mentions_tier and any(hint in detail for hint in _UNSUPPORTED_PARAM_HINTS))
    ):
        return "unsupported"
    if status == 404 and (
        mentions_param or (mentions_tier and any(hint in detail for hint in _UNSUPPORTED_404_HINTS))
    ):
        return "unsupported_transient"
    if status == 429:
        if any(marker in detail for marker in _QUOTA_OR_RATE_LIMIT_MARKERS):
            return None
        if any(marker in detail for marker in _CAPACITY_429_MARKERS) or mentions_tier:
            return "unavailable"
        return None
    if status == 503 and any(marker in detail for marker in _CAPACITY_503_MARKERS):
        return "unavailable"
    return None


def retry_after_seconds(exc: BaseException) -> float | None:
    """Delay requested by the provider (``Retry-After`` / ``retry-after-ms``), if any."""
    headers = getattr(getattr(exc, "response", None), "headers", None)
    if headers is None:
        return None
    for name, scale in (("retry-after-ms", 0.001), ("retry-after", 1.0)):
        raw = headers.get(name) if hasattr(headers, "get") else None
        try:
            value = float(str(raw).strip()) * scale if raw is not None else None
        except ValueError:
            value = None
        if value is not None and value >= 0:
            return value
    return None


def send_with_service_tier(
    create: Callable[..., Any],
    create_kwargs: dict[str, Any],
    *,
    tier: str,
    fallback_create: Callable[..., Any] | None = None,
    provider: str = "",
    standard_fallback: bool = False,
    sleep: Callable[[float], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> tuple[Any, bool]:
    """Send ``create(**create_kwargs)`` on ``tier``.

    Returns ``(response, tier_supported)``; ``tier_supported`` is ``False`` once
    the provider permanently refused the tier itself, so callers stop requesting it.
    Returns ``(None, True)`` when cancelled via ``cancel_event``.
    """
    default_create = fallback_create or create
    attempts = len(FLEX_CAPACITY_RETRY_DELAYS) + 1
    last_error: BaseException | None = None
    for attempt in range(attempts):
        if cancel_event is not None and cancel_event.is_set():
            return None, True
        try:
            return create(**create_kwargs, service_tier=tier), True
        except Exception as exc:
            rejection = service_tier_rejection(exc, provider=provider, tier=tier)
            if rejection in ("unsupported", "unsupported_transient"):
                permanent = rejection == "unsupported"
                logger.warning(
                    "Provider does not support service_tier=%s; sending on the default tier",
                    tier,
                    extra={
                        "event": "llm.service_tier.unsupported",
                        "service_tier": tier,
                        "permanent": permanent,
                    },
                )
                return default_create(**create_kwargs), not permanent
            if rejection != "unavailable":
                raise
            last_error = exc
            if attempt + 1 >= attempts:
                break
            delay = retry_after_seconds(exc)
            delay = min(delay if delay is not None else FLEX_CAPACITY_RETRY_DELAYS[attempt], MAX_RETRY_AFTER_SECONDS)
            logger.warning(
                "Flex capacity unavailable; retrying on Flex in %.1fs",
                delay,
                extra={
                    "event": "llm.service_tier.retry",
                    "service_tier": tier,
                    "attempt": attempt + 1,
                    "delay_s": delay,
                },
            )
            if (sleep is None or sleep is time.sleep) and cancel_event is not None:
                if cancel_event.wait(delay):
                    return None, True
            else:
                (sleep or time.sleep)(delay)
                if cancel_event is not None and cancel_event.is_set():
                    return None, True
    if cancel_event is not None and cancel_event.is_set():
        return None, True
    if standard_fallback:
        logger.warning(
            "Flex capacity unavailable after %d attempts; this request is sent and billed at the standard price",
            attempts,
            extra={"event": "llm.service_tier.standard_fallback", "service_tier": tier, "attempts": attempts},
        )
        return default_create(**create_kwargs), True
    raise AppError(
        FLEX_CAPACITY_EXHAUSTED_ERROR_CODE,
        {"attempts": attempts},
        f"Flex capacity is unavailable after {attempts} attempts; the request was not sent at the standard price.",
        http_status=429,
    ) from last_error


__all__ = [
    "FLEX_CAPACITY_EXHAUSTED_ERROR_CODE",
    "FLEX_CAPACITY_RETRY_DELAYS",
    "FLEX_REQUEST_TIMEOUT_SECONDS",
    "MAX_RETRY_AFTER_SECONDS",
    "retry_after_seconds",
    "send_with_service_tier",
    "service_tier_rejection",
    "service_tier_timeout_seconds",
]
