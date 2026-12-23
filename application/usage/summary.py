"""Usage and cost per provider, model, tier and feature over a time window."""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any

from config.specs.llm import LLM_PROVIDER_SPECS, get_llm_provider_spec
from config.specs.t2i import T2I_PROVIDER_SPECS, get_t2i_provider_spec
from config.specs.tts import TTS_PROVIDER_SPECS, get_tts_provider_spec
from core.usage.exchange_rates import convert_amount
from core.usage.price_book import UserPriceBook, price_book_key
from core.usage.price_table import PriceTableDocument
from core.usage.pricing import (
    SOURCE_NONE,
    ModelPrice,
    PricedCost,
    lookup_table_price,
    price_event,
    price_from_user_entry,
)
from sdk.adapters.usage import USAGE_KIND_T2I, USAGE_KIND_TTS, UsageEvent, usage_host

_COUNT_FIELDS = (
    "input_tokens",
    "cached_input_tokens",
    "cache_write_tokens",
    "output_tokens",
    "reasoning_tokens",
    "characters",
    "images",
)


def _spec(kind: str, provider: str) -> Any:
    """Provider spec for a usage kind; vision usage is filed under its LLM provider."""
    if kind == USAGE_KIND_TTS:
        return get_tts_provider_spec(provider)
    if kind == USAGE_KIND_T2I:
        return get_t2i_provider_spec(provider)
    return get_llm_provider_spec(provider)


def _official_host(kind: str, provider: str) -> str:
    spec = _spec(kind, provider)
    if spec is None:
        return ""
    return usage_host(getattr(spec, "default_cloud_base_url", "") or getattr(spec, "default_base_url", ""))


def _table_prefixes(kind: str, provider: str) -> tuple[str, ...]:
    return tuple(getattr(_spec(kind, provider), "price_table_prefixes", ()) or ())


@dataclass
class _Row:
    kind: str
    provider: str
    model: str
    tier: str
    feature: str
    relay: bool
    requests: int = 0
    counts: dict[str, int] = field(default_factory=lambda: dict.fromkeys(_COUNT_FIELDS, 0))
    cost: float = 0.0
    currency: str = ""
    priced_requests: int = 0
    sources: set[str] = field(default_factory=set)
    estimated: bool = False
    last_at: float = 0.0

    def to_payload(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "provider": self.provider,
            "model": self.model,
            "tier": self.tier,
            "feature": self.feature,
            "relay": self.relay,
            "requests": self.requests,
            "inputTokens": self.counts["input_tokens"],
            "cachedInputTokens": self.counts["cached_input_tokens"],
            "cacheWriteTokens": self.counts["cache_write_tokens"],
            "outputTokens": self.counts["output_tokens"],
            "reasoningTokens": self.counts["reasoning_tokens"],
            "characters": self.counts["characters"],
            "images": self.counts["images"],
            "cost": self.cost if self.priced_requests else None,
            "currency": self.currency,
            "pricedRequests": self.priced_requests,
            "sources": sorted(self.sources),
            "estimated": self.estimated,
            "lastAt": self.last_at,
        }


class _PriceResolver:
    """Looks each provider + model up once per summary."""

    def __init__(self, table: PriceTableDocument, book: UserPriceBook) -> None:
        self._table = table.entries
        self._book = book.prices
        self._cache: dict[tuple[str, str, str, bool], tuple[ModelPrice | None, ModelPrice | None]] = {}

    def prices(self, event: UsageEvent, *, relay: bool) -> tuple[ModelPrice | None, ModelPrice | None]:
        key = (event.kind, event.provider, event.model, relay)
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        entry = self._book.get(price_book_key(event.kind, event.provider, event.model))
        user_price = price_from_user_entry(entry.model_dump()) if entry is not None else None
        table_price = lookup_table_price(self._table, _table_prefixes(event.kind, event.provider), event.model)
        self._cache[key] = (user_price, table_price)
        return user_price, table_price


def _priced_events(
    events: Iterable[UsageEvent], resolver: _PriceResolver
) -> Iterator[tuple[UsageEvent, bool, PricedCost]]:
    """Each event with whether it went to a relay and what it cost.

    Both the cost summary and the prefilled balances read their figures here, so
    they always agree.
    """
    for event in events:
        official = _official_host(event.kind, event.provider)
        relay = bool(event.base_host and official and event.base_host != official)
        user_price, table_price = resolver.prices(event, relay=relay)
        yield event, relay, price_event(event, user_price=user_price, table_price=table_price)


def summarize_usage(
    events: list[UsageEvent],
    *,
    table: PriceTableDocument,
    book: UserPriceBook,
) -> dict[str, Any]:
    """Group ``events`` and price each one; the result is JSON-ready."""
    resolver = _PriceResolver(table, book)
    rows: dict[tuple[str, str, str, str, str, bool], _Row] = {}
    totals: dict[str, float] = {}
    features: dict[str, dict[str, Any]] = {}
    unpriced = 0
    for event, relay, cost in _priced_events(events, resolver):
        feature = features.setdefault(event.feature, {"requests": 0, "unpriced": 0, "totals": {}})
        feature["requests"] += 1
        key = (event.kind, event.provider, event.model, event.tier, event.feature, relay)
        row = rows.get(key)
        if row is None:
            row = rows[key] = _Row(*key)
        row.requests += 1
        row.last_at = max(row.last_at, event.created_at)
        for name in _COUNT_FIELDS:
            row.counts[name] += int(getattr(event, name))
        row.sources.add(cost.source)
        if cost.source == SOURCE_NONE or cost.amount is None or (row.currency and row.currency != cost.currency):
            # A row never mixes currencies in practice; a stray one is counted as unpriced.
            unpriced += 1
            feature["unpriced"] += 1
            continue
        row.currency = cost.currency
        row.cost += cost.amount
        row.priced_requests += 1
        row.estimated = row.estimated or cost.estimated
        totals[cost.currency] = totals.get(cost.currency, 0.0) + cost.amount
        feature["totals"][cost.currency] = feature["totals"].get(cost.currency, 0.0) + cost.amount
    ordered = sorted(rows.values(), key=lambda item: item.last_at, reverse=True)
    return {
        "rows": [row.to_payload() for row in ordered],
        "totals": _money_list(totals),
        "features": [
            {
                "feature": name,
                "requests": item["requests"],
                "unpricedRequests": item["unpriced"],
                "totals": _money_list(item["totals"]),
            }
            for name, item in sorted(features.items(), key=lambda pair: -pair[1]["requests"])
        ],
        "requests": len(events),
        "unpricedRequests": unpriced,
        "priceTable": {
            "fetchedAt": table.fetched_at,
            "sourceUrl": table.source_url,
            "models": len(table.entries),
        },
        "billingUrls": billing_urls(),
    }


def billing_urls() -> dict[str, str]:
    """Each provider's own balance or billing page, keyed by the name usage is filed under."""
    urls: dict[str, str] = {}
    for specs in (LLM_PROVIDER_SPECS, TTS_PROVIDER_SPECS, T2I_PROVIDER_SPECS):
        for spec in specs:
            if spec.billing_url:
                urls.setdefault(spec.id, spec.billing_url)
    return urls


def _money_list(amounts: Mapping[str, float]) -> list[dict[str, Any]]:
    return [{"currency": currency, "cost": amount} for currency, amount in sorted(amounts.items())]


def prefilled_balances(
    events: list[UsageEvent],
    *,
    table: PriceTableDocument,
    book: UserPriceBook,
    rates: Mapping[str, float],
) -> list[dict[str, Any]]:
    """What is left of each prefilled balance after the spending recorded since it was set.

    Spending billed in another currency is converted at ``rates``; requests that
    could not be priced are counted so the figure is not mistaken for exact.
    """
    resolver = _PriceResolver(table, book)
    results: list[dict[str, Any]] = []
    for provider, balance in sorted(book.balances.items()):
        spent = 0.0
        unpriced = 0
        total_spent = 0.0
        total_unpriced = 0
        matching = (event for event in events if event.provider == provider)
        for event, _relay, cost in _priced_events(matching, resolver):
            converted = (
                None if cost.amount is None else convert_amount(cost.amount, cost.currency, balance.currency, rates)
            )
            if converted is None:
                total_unpriced += 1
                if event.created_at >= balance.set_at:
                    unpriced += 1
            else:
                total_spent += converted
                if event.created_at >= balance.set_at:
                    spent += converted
        results.append(
            {
                "provider": provider,
                "amount": balance.amount,
                "currency": balance.currency,
                "setAt": balance.set_at,
                "spent": spent,
                "remaining": balance.amount - spent,
                "totalSpent": total_spent,
                "totalUnpricedRequests": total_unpriced,
                "unpricedRequests": unpriced,
            }
        )
    return results


def user_prices_payload(book: UserPriceBook) -> Mapping[str, Any]:
    return {key: price.model_dump(exclude_none=True) for key, price in sorted(book.prices.items())}


__all__ = ["billing_urls", "prefilled_balances", "summarize_usage", "user_prices_payload"]
