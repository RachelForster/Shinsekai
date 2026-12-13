"""Send OpenAI-compatible requests on a non-default processing tier (Flex).

Flex is cheaper but may be refused when capacity is short. The rules here never
bill a request twice and never silently switch to the standard price:

* 400/404/422 naming ``service_tier``/flex — the model (or, on OpenRouter, every
  endpoint for it) does not support the tier: the request was not processed, so
  it is sent once without the tier and the caller stops sending it.
* Flex capacity exhausted, so the request was not processed — OpenAI answers
  429 "Resource Unavailable"; Gemini answers 503 "at capacity" (``UNAVAILABLE``)
  or 429 ``RESOURCE_EXHAUSTED``. It is retried on Flex with a growing backoff
  (honouring ``Retry-After``). When every attempt fails it either raises
  :data:`FLEX_CAPACITY_EXHAUSTED_ERROR_CODE` or, only if the user enabled the
  standard-price fallback, is sent once more on the standard tier.
* Anything else (timeouts, disconnects, other 5xx, ordinary rate limits) is
  re-raised and never resent, because the provider may already have produced a
  billed completion.

Flex requests may queue for minutes (Google targets 1-15 min), so adapters give
them :data:`FLEX_REQUEST_TIMEOUT_SECONDS` instead of the SDK default.
"""

from __future__ import annotations

from collections.abc import Callable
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

_CAPACITY_429_MARKERS = ("resource unavailable", "resource_exhausted", "resource exhausted", "flex")
_CAPACITY_503_MARKERS = ("capacity", "unavailable", "overloaded")


def _status_code(exc: BaseException) -> int | None:
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(getattr(exc, "response", None), "status_code", None)
    return status if isinstance(status, int) else None


def service_tier_rejection(exc: BaseException) -> str | None:
    """Return ``"unsupported"``, ``"unavailable"`` or ``None`` for an exception."""
    status = _status_code(exc)
    detail = f"{exc} {getattr(exc, 'body', '') or ''}".casefold()
    if status in (400, 404, 422) and ("service_tier" in detail or "service tier" in detail or "flex" in detail):
        return "unsupported"
    if status == 429 and any(marker in detail for marker in _CAPACITY_429_MARKERS):
        return "unavailable"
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
    standard_fallback: bool = False,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[Any, bool]:
    """Send ``create(**create_kwargs)`` on ``tier``.

    Returns ``(response, tier_supported)``; ``tier_supported`` is ``False`` once
    the provider refused the tier itself, so callers stop requesting it.
    """
    attempts = len(FLEX_CAPACITY_RETRY_DELAYS) + 1
    last_error: BaseException | None = None
    for attempt in range(attempts):
        try:
            return create(**create_kwargs, service_tier=tier), True
        except Exception as exc:
            rejection = service_tier_rejection(exc)
            if rejection == "unsupported":
                logger.warning(
                    "Provider does not support service_tier=%s; sending on the default tier",
                    tier,
                    extra={"event": "llm.service_tier.unsupported", "service_tier": tier},
                )
                return create(**create_kwargs), False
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
            sleep(delay)
    if standard_fallback:
        logger.warning(
            "Flex capacity unavailable after %d attempts; this request is sent and billed at the standard price",
            attempts,
            extra={"event": "llm.service_tier.standard_fallback", "service_tier": tier, "attempts": attempts},
        )
        return create(**create_kwargs), True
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
]
