"""Download and keep the public model price table.

The table is LiteLLM's ``model_prices_and_context_window.json``: community
maintained list prices in USD per token. Only the price fields are kept, which
shrinks it to a fraction of the download.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
import json
import re
import time
from typing import Any

from pydantic import BaseModel, Field
import requests

from core.storage.codecs import PydanticJsonCodec
from core.storage.file_store import FileDocumentStore
from core.storage.layout import StorageLayout

PRICE_TABLE_URLS: tuple[str, ...] = (
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
    "https://cdn.jsdelivr.net/gh/BerriAI/litellm@main/model_prices_and_context_window.json",
)
PRICE_TABLE_MAX_AGE_SECONDS = 24 * 3600
PRICE_TABLE_MAX_BYTES = 16 * 1024 * 1024
PRICE_TABLE_TIMEOUT_SECONDS = 20

_KEPT_FIELD_RE = re.compile(
    r"^(?:(?:input_cost_per_token|output_cost_per_token|cache_read_input_token_cost"
    r"|cache_creation_input_token_cost)(?:_above_\d+k_tokens)?(?:_flex)?"
    r"|input_cost_per_character|output_cost_per_image)$"
)


class PriceTableDocument(BaseModel):
    """Trimmed price table plus when and where it was fetched."""

    fetched_at: float = 0.0
    source_url: str = ""
    entries: dict[str, dict[str, Any]] = Field(default_factory=dict)


def _kept_prices(value: Mapping[str, Any]) -> dict[str, Any]:
    prices: dict[str, Any] = {}
    for field, number in value.items():
        if not isinstance(field, str) or not _KEPT_FIELD_RE.match(field):
            continue
        if isinstance(number, (int, float)) and not isinstance(number, bool) and number >= 0:
            prices[field] = float(number)
    return prices


def trim_price_table(raw: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Keep only models that carry a price, and only their price fields."""
    entries: dict[str, dict[str, Any]] = {}
    for key, value in raw.items():
        if not isinstance(key, str) or not isinstance(value, Mapping):
            continue
        prices = _kept_prices(value)
        tiers = value.get("tiered_pricing")
        if isinstance(tiers, list):
            bands = []
            for tier in tiers:
                span = tier.get("range") if isinstance(tier, Mapping) else None
                band = _kept_prices(tier) if isinstance(tier, Mapping) else {}
                if band and isinstance(span, list) and span and isinstance(span[0], (int, float)):
                    bands.append({**band, "range": [float(span[0])]})
            if bands:
                prices["tiered_pricing"] = bands
        if prices:
            entries[key] = prices
    return entries


def _http_get(url: str) -> bytes:
    with requests.get(url, timeout=PRICE_TABLE_TIMEOUT_SECONDS, stream=True) as response:
        response.raise_for_status()
        chunks: list[bytes] = []
        size = 0
        for chunk in response.iter_content(chunk_size=65536):
            size += len(chunk)
            if size > PRICE_TABLE_MAX_BYTES:
                raise ValueError("price table is larger than expected")
            chunks.append(chunk)
        return b"".join(chunks)


def download_price_table(
    *,
    http_get: Callable[[str], bytes] = _http_get,
    clock: Callable[[], float] = time.time,
    urls: tuple[str, ...] = PRICE_TABLE_URLS,
) -> PriceTableDocument:
    """Fetch the table from the first source that answers with usable data."""
    last_error: Exception | None = None
    for url in urls:
        try:
            raw = json.loads(http_get(url).decode("utf-8"))
            entries = trim_price_table(raw) if isinstance(raw, Mapping) else {}
            if not entries:
                raise ValueError("price table has no priced models")
            return PriceTableDocument(fetched_at=float(clock()), source_url=url, entries=entries)
        except Exception as exc:  # noqa: BLE001 - try the next mirror, report the last failure
            last_error = exc
    raise RuntimeError("price table download failed") from last_error


def open_price_table_store(layout: StorageLayout) -> FileDocumentStore[PriceTableDocument]:
    return FileDocumentStore(
        "cache.usage_price_table",
        layout.cache_file("usage/price_table.json"),
        PydanticJsonCodec(PriceTableDocument),
    )


def price_table_is_stale(
    document: PriceTableDocument, *, now: float, max_age: float = PRICE_TABLE_MAX_AGE_SECONDS
) -> bool:
    return not document.entries or now - document.fetched_at > max_age


__all__ = [
    "PRICE_TABLE_MAX_AGE_SECONDS",
    "PRICE_TABLE_URLS",
    "PriceTableDocument",
    "download_price_table",
    "open_price_table_store",
    "price_table_is_stale",
    "trim_price_table",
]
