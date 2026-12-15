"""Exchange rates for showing costs in the user's currency.

Costs are stored in the currency they were billed in. Rates are quoted against
USD and refreshed daily from a free public source; until the first download
succeeds a built-in table is used and marked as ``fallback``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
import time
from typing import Any

from pydantic import BaseModel, Field
import requests

from core.storage.codecs import PydanticJsonCodec
from core.storage.file_store import FileDocumentStore
from core.storage.layout import StorageLayout

DISPLAY_CURRENCIES: tuple[str, ...] = ("CNY", "JPY", "USD", "HKD", "EUR", "GBP", "KRW", "TWD", "SGD")
REQUIRED_CURRENCIES: frozenset[str] = frozenset({"CNY", "JPY", "HKD"})
EXCHANGE_RATE_URLS: tuple[str, ...] = (
    "https://open.er-api.com/v6/latest/USD",
    "https://api.frankfurter.dev/v1/latest?base=USD",
)
EXCHANGE_RATE_MAX_AGE_SECONDS = 24 * 3600
EXCHANGE_RATE_TIMEOUT_SECONDS = 12
# Units of each currency per one USD; only used until real rates are downloaded.
FALLBACK_RATES: dict[str, float] = {
    "USD": 1.0,
    "CNY": 6.7,
    "JPY": 161.0,
    "HKD": 7.83,
    "EUR": 0.92,
    "GBP": 0.77,
    "KRW": 1325.0,
    "TWD": 33.0,
    "SGD": 1.3,
}


class ExchangeRateDocument(BaseModel):
    """Units of each currency per one USD."""

    fetched_at: float = 0.0
    source_url: str = ""
    rates: dict[str, float] = Field(default_factory=lambda: dict(FALLBACK_RATES))

    @property
    def fallback(self) -> bool:
        return self.fetched_at <= 0


def _http_get_json(url: str) -> Any:
    response = requests.get(url, timeout=EXCHANGE_RATE_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()


def _usable_rates(payload: Any) -> dict[str, float]:
    raw = payload.get("rates") if isinstance(payload, Mapping) else None
    if not isinstance(raw, Mapping):
        raise ValueError("no rates in response")
    rates = {"USD": 1.0}
    for currency in DISPLAY_CURRENCIES:
        value = raw.get(currency, rates.get(currency))
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            rates[currency] = float(value)
        elif currency in REQUIRED_CURRENCIES:
            raise ValueError(f"no usable rate for {currency}")
        else:
            rates[currency] = FALLBACK_RATES[currency]  # e.g. a source that does not quote TWD
    return rates


def download_exchange_rates(
    *,
    http_get_json: Callable[[str], Any] = _http_get_json,
    clock: Callable[[], float] = time.time,
    urls: tuple[str, ...] = EXCHANGE_RATE_URLS,
) -> ExchangeRateDocument:
    """Fetch rates from the first source that quotes the main currencies."""
    last_error: Exception | None = None
    for url in urls:
        try:
            return ExchangeRateDocument(
                fetched_at=float(clock()), source_url=url, rates=_usable_rates(http_get_json(url))
            )
        except Exception as exc:  # noqa: BLE001 - try the next source
            last_error = exc
    raise RuntimeError("exchange rate download failed") from last_error


def convert_amount(amount: float, source: str, target: str, rates: Mapping[str, float]) -> float | None:
    """``amount`` of ``source`` currency in ``target`` currency; ``None`` for an unknown currency."""
    source_code, target_code = str(source or "").upper(), str(target or "").upper()
    if source_code == target_code:
        return amount
    source_rate, target_rate = rates.get(source_code), rates.get(target_code)
    if not source_rate or not target_rate:
        return None
    return amount / source_rate * target_rate


def open_exchange_rate_store(layout: StorageLayout) -> FileDocumentStore[ExchangeRateDocument]:
    return FileDocumentStore(
        "cache.usage_exchange_rates",
        layout.cache_file("usage/exchange_rates.json"),
        PydanticJsonCodec(ExchangeRateDocument),
    )


__all__ = [
    "DISPLAY_CURRENCIES",
    "EXCHANGE_RATE_MAX_AGE_SECONDS",
    "FALLBACK_RATES",
    "ExchangeRateDocument",
    "convert_amount",
    "download_exchange_rates",
    "open_exchange_rate_store",
]
