"""Turn usage counts into money, from a price table and the user's own prices.

Prices are kept per one million tokens (text models) or per ten thousand
characters (speech). A request is priced in this order:

1. the provider's own figure for that request, when it sent one;
2. the user's price for that provider + model;
3. the downloaded public price table (LiteLLM's ``model_prices_and_context_window``).

The public table lists official list prices in USD. It knows nothing about a
relay's multiplier or a regional price list, so a cost taken from it is flagged
as an estimate, and as ``relay`` when the request went to a non-official host.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
import re
from typing import Any

from sdk.adapters.usage import USAGE_KIND_T2I, USAGE_KIND_TTS, UsageEvent

TOKENS_PER_UNIT = 1_000_000
CHARACTERS_PER_UNIT = 10_000
DEFAULT_FLEX_MULTIPLIER = 0.5

SOURCE_REPORTED = "reported"
SOURCE_USER = "user"
SOURCE_TABLE = "table"
SOURCE_NONE = "none"

_DATE_SUFFIX_RE = re.compile(r"-(?:\d{8}|\d{4}-\d{2}-\d{2})$")
_ABOVE_RE = re.compile(r"^input_cost_per_token_above_(\d+)k_tokens$")


@dataclass(frozen=True, slots=True)
class PriceBand:
    """Rates per million tokens for prompts longer than ``min_input_tokens``."""

    min_input_tokens: int = 0
    input: float = 0.0
    output: float = 0.0
    cached_input: float | None = None
    cache_write: float | None = None
    flex_input: float | None = None
    flex_output: float | None = None
    flex_cached_input: float | None = None


@dataclass(frozen=True, slots=True)
class ModelPrice:
    """Prices of one model: token bands (longest prompts last) or a per-character rate."""

    bands: tuple[PriceBand, ...] = (PriceBand(),)
    per_10k_characters: float = 0.0
    per_image: float | None = None
    currency: str = "USD"

    def band_for(self, input_tokens: int) -> PriceBand:
        chosen = self.bands[0]
        for band in self.bands:
            if input_tokens > band.min_input_tokens:
                chosen = band
        return chosen


@dataclass(frozen=True, slots=True)
class PricedCost:
    """Cost of one request and where its price came from."""

    amount: float | None
    currency: str
    source: str
    estimated: bool = True


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None


def _per_million(entry: Mapping[str, Any], key: str) -> float | None:
    number = _number(entry.get(key))
    return None if number is None else number * TOKENS_PER_UNIT


def _band(entry: Mapping[str, Any], min_tokens: int, suffix: str, base: PriceBand | None) -> PriceBand | None:
    """One band from keys ending in ``suffix``; missing rates fall back to ``base``."""
    input_price = _per_million(entry, f"input_cost_per_token{suffix}")
    output_price = _per_million(entry, f"output_cost_per_token{suffix}")
    if input_price is None and output_price is None:
        return None

    def pick(value: float | None, name: str) -> float | None:
        return value if value is not None else (getattr(base, name) if base is not None else None)

    return PriceBand(
        min_input_tokens=min_tokens,
        input=pick(input_price, "input") or 0.0,
        output=pick(output_price, "output") or 0.0,
        cached_input=pick(_per_million(entry, f"cache_read_input_token_cost{suffix}"), "cached_input"),
        cache_write=pick(_per_million(entry, f"cache_creation_input_token_cost{suffix}"), "cache_write"),
        flex_input=_per_million(entry, f"input_cost_per_token{suffix}_flex"),
        flex_output=_per_million(entry, f"output_cost_per_token{suffix}_flex"),
        flex_cached_input=_per_million(entry, f"cache_read_input_token_cost{suffix}_flex"),
    )


def price_from_table_entry(entry: Mapping[str, Any]) -> ModelPrice | None:
    """Read one LiteLLM table entry; ``None`` when it carries no usable price.

    Handles flat prices, ``*_above_<N>k_tokens`` long-prompt prices, ``*_flex``
    prices and ``tiered_pricing`` (a list of bands with a token ``range``).
    """
    bands: list[PriceBand] = []
    tiered = entry.get("tiered_pricing")
    if isinstance(tiered, list):
        for tier in tiered:
            if not isinstance(tier, Mapping):
                continue
            span = tier.get("range")
            low = _number(span[0]) if isinstance(span, list) and span else 0.0
            band = _band(tier, int(low or 0), "", None)
            if band is not None:
                bands.append(band)
    else:
        base = _band(entry, 0, "", None)
        if base is not None:
            bands.append(base)
            thresholds = sorted(
                {int(match.group(1)) for key in entry if (match := _ABOVE_RE.match(str(key)))}
            )
            for thousands in thresholds:
                band = _band(entry, thousands * 1000, f"_above_{thousands}k_tokens", base)
                if band is not None:
                    bands.append(band)
    per_character = _number(entry.get("input_cost_per_character"))
    per_image = _number(entry.get("output_cost_per_image"))
    if not bands and per_character is None and per_image is None:
        return None
    return ModelPrice(
        bands=tuple(sorted(bands, key=lambda band: band.min_input_tokens)) or (PriceBand(),),
        per_10k_characters=(per_character or 0.0) * CHARACTERS_PER_UNIT,
        per_image=per_image,
    )


def price_from_user_entry(entry: Mapping[str, Any]) -> ModelPrice | None:
    """Read a user price (``input`` / ``output`` / ``cached_input`` per million tokens)."""
    input_price = _number(entry.get("input"))
    output_price = _number(entry.get("output"))
    characters = _number(entry.get("per_10k_characters"))
    per_image = _number(entry.get("per_image"))
    if input_price is None and output_price is None and characters is None and per_image is None:
        return None
    band = PriceBand(
        input=input_price or 0.0,
        output=output_price or 0.0,
        cached_input=_number(entry.get("cached_input")),
        cache_write=_number(entry.get("cache_write")),
    )
    return ModelPrice(
        bands=(band,),
        per_10k_characters=characters or 0.0,
        per_image=per_image,
        currency=str(entry.get("currency") or "USD").strip().upper() or "USD",
    )


def table_key_candidates(prefixes: tuple[str, ...], model: str) -> list[str]:
    """Keys under which ``model`` may be listed in the public table, best first."""
    clean = str(model or "").strip()
    if not clean:
        return []
    names = [clean]
    lowered = clean.lower()
    if lowered != clean:
        names.append(lowered)
    undated = _DATE_SUFFIX_RE.sub("", lowered)
    if undated != lowered:
        names.append(undated)
    if "/" in clean:  # routers name models "vendor/model"
        names.append(lowered.split("/", 1)[1])
    candidates: list[str] = []
    for name in names:
        for prefix in prefixes:
            candidates.append(f"{prefix}/{name}" if prefix else name)
    seen: set[str] = set()
    return [key for key in candidates if not (key in seen or seen.add(key))]


def lookup_table_price(
    table: Mapping[str, Any], prefixes: tuple[str, ...], model: str
) -> ModelPrice | None:
    for key in table_key_candidates(prefixes, model):
        entry = table.get(key)
        if isinstance(entry, Mapping):
            price = price_from_table_entry(entry)
            if price is not None:
                return price
    return None


def _rates(price: ModelPrice, event: UsageEvent) -> tuple[float, float, float, float]:
    """``(input, cached_input, cache_write, output)`` rates that apply to ``event``."""
    band = price.band_for(event.input_tokens)
    input_rate, output_rate = band.input, band.output
    cached_rate = band.cached_input if band.cached_input is not None else band.input
    write_rate = band.cache_write if band.cache_write is not None else band.input
    if event.tier != "flex":
        return input_rate, cached_rate, write_rate, output_rate
    if band.flex_input is None and band.flex_output is None:
        # The table has no Flex price for this model; both OpenAI and Gemini bill Flex at half.
        return tuple(  # type: ignore[return-value]
            rate * DEFAULT_FLEX_MULTIPLIER for rate in (input_rate, cached_rate, write_rate, output_rate)
        )
    return (
        band.flex_input if band.flex_input is not None else input_rate,
        band.flex_cached_input if band.flex_cached_input is not None else cached_rate,
        write_rate,
        band.flex_output if band.flex_output is not None else output_rate,
    )


def cost_at_price(price: ModelPrice, event: UsageEvent) -> float | None:
    """Cost of ``event`` at ``price``, in ``price.currency``; ``None`` when ``price`` has no rate for it."""
    if event.kind == USAGE_KIND_TTS:
        if not price.per_10k_characters:
            return None  # token-billed speech models: characters alone do not price them
        return event.characters * price.per_10k_characters / CHARACTERS_PER_UNIT
    if event.kind == USAGE_KIND_T2I:
        return None if price.per_image is None else event.images * price.per_image
    input_rate, cached_rate, write_rate, output_rate = _rates(price, event)
    cached = min(event.cached_input_tokens, event.input_tokens)
    written = min(event.cache_write_tokens, event.input_tokens - cached)
    plain = event.input_tokens - cached - written
    return (
        plain * input_rate + cached * cached_rate + written * write_rate + event.output_tokens * output_rate
    ) / TOKENS_PER_UNIT


def price_event(
    event: UsageEvent,
    *,
    user_price: ModelPrice | None,
    table_price: ModelPrice | None,
) -> PricedCost:
    """Cost of one request by the best available source."""
    if event.reported_cost is not None:
        return PricedCost(event.reported_cost, event.reported_currency or "USD", SOURCE_REPORTED, estimated=False)
    for price, source in ((user_price, SOURCE_USER), (table_price, SOURCE_TABLE)):
        amount = cost_at_price(price, event) if price is not None else None
        if price is not None and amount is not None:
            return PricedCost(amount, price.currency, source)
    return PricedCost(None, "", SOURCE_NONE)


__all__ = [
    "CHARACTERS_PER_UNIT",
    "DEFAULT_FLEX_MULTIPLIER",
    "SOURCE_NONE",
    "SOURCE_REPORTED",
    "SOURCE_TABLE",
    "SOURCE_USER",
    "TOKENS_PER_UNIT",
    "ModelPrice",
    "PriceBand",
    "PricedCost",
    "cost_at_price",
    "lookup_table_price",
    "price_event",
    "price_from_table_entry",
    "price_from_user_entry",
    "table_key_candidates",
]
