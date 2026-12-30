"""Cost calculation from the public table, the user's prices and provider-reported cost."""

from __future__ import annotations

import pytest

from application.usage.balances import query_configured_balances
from application.usage.summary import summarize_usage
from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores import SqliteUsageStore
from core.usage.balance import Balance, query_balance
from core.usage.price_book import UserPrice, UserPriceBook
from core.usage.price_table import PriceTableDocument, download_price_table, trim_price_table
from core.usage.pricing import cost_at_price, lookup_table_price, price_from_table_entry
from sdk.adapters.usage import UsageEvent

RAW_TABLE = {
    "sample_spec": {"mode": "chat"},
    "gpt-4o": {"input_cost_per_token": 2.5e-06, "output_cost_per_token": 1e-05, "cache_read_input_token_cost": 1.25e-06},
    "gemini/gemini-2.5-pro": {
        "input_cost_per_token": 1.25e-06,
        "output_cost_per_token": 1e-05,
        "input_cost_per_token_above_200k_tokens": 2.5e-06,
        "output_cost_per_token_above_200k_tokens": 1.5e-05,
        "input_cost_per_token_flex": 6.25e-07,
        "output_cost_per_token_flex": 5e-06,
        "max_input_tokens": 1048576,
    },
    "dashscope/qwen-plus": {
        "tiered_pricing": [
            {"input_cost_per_token": 4e-07, "output_cost_per_token": 1.2e-06, "range": [0, 256000.0]},
            {"input_cost_per_token": 1.2e-06, "output_cost_per_token": 3.6e-06, "range": [256000.0, 1000000.0]},
        ]
    },
    "tts-1": {"input_cost_per_character": 1.5e-05},
}
TABLE = trim_price_table(RAW_TABLE)


def _llm(model: str, **counts) -> UsageEvent:
    return UsageEvent(kind="llm", provider="x", model=model, **counts)


def _cost(prefixes, model, **counts) -> float:
    price = lookup_table_price(TABLE, prefixes, model)
    assert price is not None
    return cost_at_price(price, _llm(model, **counts))


def test_trim_keeps_only_priced_models_and_price_fields():
    assert "sample_spec" not in TABLE
    assert "max_input_tokens" not in TABLE["gemini/gemini-2.5-pro"]
    assert len(TABLE["dashscope/qwen-plus"]["tiered_pricing"]) == 2


def test_cached_input_is_billed_at_the_cache_rate():
    cost = _cost(("",), "gpt-4o", input_tokens=1_000_000, cached_input_tokens=400_000)
    assert cost == pytest.approx(0.6 * 2.5 + 0.4 * 1.25)


def test_long_prompts_use_the_above_threshold_price():
    assert _cost(("gemini",), "gemini-2.5-pro", input_tokens=100_000, output_tokens=100_000) == pytest.approx(1.125)
    assert _cost(("gemini",), "gemini-2.5-pro", input_tokens=1_000_000, output_tokens=1_000_000) == pytest.approx(17.5)


def test_flex_uses_the_listed_flex_price_or_half_when_none_is_listed():
    assert _cost(("gemini",), "gemini-2.5-pro", input_tokens=100_000, tier="flex") == pytest.approx(0.0625)
    assert _cost(("",), "gpt-4o", input_tokens=1_000_000, tier="flex") == pytest.approx(1.25)


def test_tiered_pricing_picks_the_band_of_the_prompt_size():
    assert _cost(("dashscope",), "qwen-plus", input_tokens=100_000) == pytest.approx(0.04)
    assert _cost(("dashscope",), "qwen-plus", input_tokens=300_000) == pytest.approx(0.36)


def test_dated_and_router_model_names_fall_back_to_the_base_entry():
    assert lookup_table_price(TABLE, ("",), "gpt-4o-2024-08-06") is not None
    assert lookup_table_price(TABLE, ("openrouter", ""), "openai/gpt-4o") is not None
    assert lookup_table_price(TABLE, ("",), "unknown-model") is None
    assert price_from_table_entry({"mode": "chat"}) is None


def test_summary_prefers_reported_cost_then_user_price_then_table():
    events = [
        UsageEvent(kind="llm", provider="OpenRouter", model="openai/gpt-4o", feature="chat", input_tokens=10,
                   reported_cost=0.5, reported_currency="USD", base_host="openrouter.ai"),
        UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", feature="chat", input_tokens=1_000_000,
                   base_host="relay.example.com"),
        UsageEvent(kind="llm", provider="Gemini", model="gemini-2.5-pro", feature="memory", input_tokens=100_000,
                   base_host="generativelanguage.googleapis.com"),
        UsageEvent(kind="tts", provider="fish-audio-cloud", model="s1", feature="speech", characters=500),
    ]
    book = UserPriceBook(prices={"llm:ChatGPT:gpt-4o": UserPrice(input=7, output=7, currency="cny")})
    summary = summarize_usage(events, table=PriceTableDocument(fetched_at=1.0, entries=TABLE), book=book)
    rows = {row["model"]: row for row in summary["rows"]}

    assert rows["openai/gpt-4o"]["cost"] == 0.5 and rows["openai/gpt-4o"]["estimated"] is False
    assert rows["gpt-4o"]["cost"] == pytest.approx(7.0) and rows["gpt-4o"]["currency"] == "CNY"
    assert rows["gpt-4o"]["relay"] is True
    assert rows["gemini-2.5-pro"]["cost"] == pytest.approx(0.125) and rows["gemini-2.5-pro"]["sources"] == ["table"]
    assert rows["s1"]["cost"] is None and rows["s1"]["characters"] == 500
    assert summary["unpricedRequests"] == 1
    assert {total["currency"]: total["cost"] for total in summary["totals"]} == pytest.approx({"CNY": 7.0, "USD": 0.625})


def test_usage_store_round_trips_events_and_filters_by_time():
    store = SqliteUsageStore(SqliteEngine("t", ":memory:"))
    store.migrate()
    store.record(UsageEvent(kind="llm", provider="p", model="m", input_tokens=5, created_at=100.0))
    store.record(UsageEvent(kind="tts", provider="p", model="v", characters=9, reported_cost=0.1, created_at=200.0))

    assert [event.created_at for event in store.events()] == [100.0, 200.0]
    (recent,) = store.events(since=150.0)
    assert recent.characters == 9 and recent.reported_cost == 0.1
    assert store.clear() == 2 and store.events() == []


def test_price_table_download_falls_back_to_the_next_mirror():
    import json

    def http_get(url: str) -> bytes:
        if "first" in url:
            raise OSError("unreachable")
        return json.dumps(RAW_TABLE).encode()

    document = download_price_table(http_get=http_get, clock=lambda: 42.0, urls=("https://first", "https://second"))
    assert document.source_url == "https://second" and document.fetched_at == 42.0 and "gpt-4o" in document.entries
    with pytest.raises(RuntimeError):
        download_price_table(http_get=lambda url: b"{}", urls=("https://first",))


def test_balance_lookups_read_each_providers_fields():
    def get(url, headers):
        assert headers.get("Authorization") == "Bearer sk-test" or headers.get("xi-api-key") == "sk-test"
        if url == "https://api.deepseek.com/user/balance":
            return {"balance_infos": [{"currency": "CNY", "total_balance": "110.50"}]}
        if url == "https://openrouter.ai/api/v1/key":
            return {"data": {"limit": 20, "limit_remaining": 12.5, "usage": 7.5}}
        if url == "https://api.elevenlabs.io/v1/user/subscription":
            return {"character_count": 2500, "character_limit": 10000}
        if url == "https://relay.example.com/v1/dashboard/billing/subscription":
            return {"hard_limit_usd": 50}
        if url == "https://relay.example.com/v1/dashboard/billing/usage":
            return {"total_usage": 1250}
        raise AssertionError(url)

    def ask(api, base_url=""):
        return query_balance(api, base_url=base_url, api_key="sk-test", http_get_json=get)

    assert ask("deepseek", "https://api.deepseek.com/v1") == Balance(remaining=110.5, unit="CNY")
    assert ask("openrouter") == Balance(remaining=12.5, used=7.5, limit=20, unit="USD")
    assert ask("elevenlabs") == Balance(remaining=7500, used=2500, limit=10000, unit="characters")
    assert ask("relay", "https://relay.example.com/v1") == Balance(remaining=37.5, used=12.5, limit=50)
    with pytest.raises(KeyError):
        ask("nope")


def test_configured_balances_route_relay_keys_and_never_return_keys():
    from types import SimpleNamespace

    api_config = SimpleNamespace(
        llm_api_key={"Deepseek": "sk-a", "ChatGPT": "sk-b", "Gemini": "sk-c"},
        llm_base_urls={"ChatGPT": "https://relay.example.com/v1"},
        llm_provider="Deepseek",
        llm_base_url="",
        tts_provider="none",
    )
    asked: list[tuple[str, str]] = []

    def query(api, *, base_url, api_key):
        asked.append((api, base_url))
        if api == "relay":
            raise ValueError("no dashboard")
        return Balance(remaining=3.0, unit="CNY")

    results = {item["provider"]: item for item in query_configured_balances(api_config, query=query)}
    assert results["Deepseek"]["status"] == "ok" and results["Deepseek"]["remaining"] == 3.0
    assert results["ChatGPT"]["status"] == "unsupported" and results["ChatGPT"]["relay"] is True
    assert results["Gemini"]["status"] == "unsupported"
    assert ("relay", "https://relay.example.com/v1") in asked
    assert "sk-" not in repr(results)


def test_exchange_rates_fall_back_to_the_next_source_and_convert_between_currencies():
    from core.usage.exchange_rates import ExchangeRateDocument, convert_amount, download_exchange_rates

    def get(url):
        if "first" in url:
            return {"rates": {"CNY": 7.0}}  # JPY and HKD missing: unusable
        return {"rates": {"USD": 1, "CNY": 7.0, "JPY": 150.0, "HKD": 7.8, "EUR": 0.9}}

    document = download_exchange_rates(http_get_json=get, clock=lambda: 9.0, urls=("https://first", "https://second"))
    assert document.source_url == "https://second" and not document.fallback
    assert ExchangeRateDocument().fallback
    assert convert_amount(14.0, "CNY", "USD", document.rates) == pytest.approx(2.0)
    assert convert_amount(1.0, "USD", "JPY", document.rates) == pytest.approx(150.0)
    assert convert_amount(7.0, "cny", "hkd", document.rates) == pytest.approx(7.8)
    assert document.rates["EUR"] == 0.9 and document.rates["TWD"] > 0  # unquoted ones keep the built-in rate
    assert convert_amount(1.0, "XXX", "USD", document.rates) is None


def test_summary_totals_each_feature_in_its_billing_currency():
    events = [
        UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", feature="chat", input_tokens=1_000_000),
        UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", feature="chat", input_tokens=1_000_000),
        UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", feature="memory", input_tokens=400_000),
        UsageEvent(kind="tts", provider="fish-audio-cloud", model="s1", feature="speech", characters=10),
    ]
    summary = summarize_usage(events, table=PriceTableDocument(entries=TABLE), book=UserPriceBook())
    features = {item["feature"]: item for item in summary["features"]}
    assert features["chat"]["requests"] == 2
    assert features["chat"]["totals"] == [{"currency": "USD", "cost": pytest.approx(5.0)}]
    assert features["memory"]["totals"] == [{"currency": "USD", "cost": pytest.approx(1.0)}]
    assert features["speech"]["totals"] == [] and features["speech"]["unpricedRequests"] == 1


def test_prefilled_balance_is_reduced_by_later_spending_in_its_own_currency(tmp_path):
    from application.usage.track_usage import UsageService
    from core.storage.layout import StorageLayout
    from core.usage.exchange_rates import ExchangeRateDocument

    store = SqliteUsageStore(SqliteEngine("t", ":memory:"))
    store.migrate()
    now = [1000.0]
    service = UsageService(
        StorageLayout(tmp_path),
        store,
        download=lambda: PriceTableDocument(fetched_at=now[0], entries=TABLE),
        download_rates=lambda: ExchangeRateDocument(
            fetched_at=now[0], rates={"USD": 1.0, "CNY": 7.0, "JPY": 150.0, "HKD": 7.8}
        ),
        clock=lambda: now[0],
    )
    service.refresh_price_table()
    store.record(UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", input_tokens=1_000_000, created_at=900.0))

    (balance,) = service.set_prefilled_balance("ChatGPT", 70.0, "cny")
    assert balance["remaining"] == pytest.approx(70.0)  # spending before the balance was entered is ignored

    store.record(UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", input_tokens=2_000_000, created_at=1100.0))
    store.record(UsageEvent(kind="llm", provider="Gemini", model="gemini-2.5-pro", input_tokens=10, created_at=1100.0))
    (balance,) = service.prefilled_balances()
    assert balance["spent"] == pytest.approx(35.0)  # 5 USD at 7 CNY
    assert balance["remaining"] == pytest.approx(35.0) and balance["currency"] == "CNY"

    assert balance["totalSpent"] == pytest.approx(52.5)
    now[0] = 1200.0
    (balance,) = service.set_prefilled_balance("ChatGPT", 100.0, "CNY")
    assert (balance["remaining"], balance["spent"]) == (100.0, 0.0)
    assert balance["totalSpent"] == pytest.approx(52.5)
    assert service.summary()["requests"] == 3
    store.record(UsageEvent(kind="llm", provider="ChatGPT", model="gpt-4o", input_tokens=1_000_000, created_at=1300.0))
    (balance,) = service.prefilled_balances()
    assert balance["remaining"] == pytest.approx(82.5)
    assert balance["totalSpent"] == pytest.approx(70.0)
    # Cached balances must follow prunes and must not share mutable results with the UI.
    balance["totalSpent"] = -1
    assert service.prefilled_balances()[0]["totalSpent"] == pytest.approx(70.0)
    assert store.prune(older_than=950) == 1
    assert service.prefilled_balances()[0]["totalSpent"] == pytest.approx(52.5)
    assert service.prefilled_balances()[0]["remaining"] == pytest.approx(82.5)

    rates = service.summary()["exchangeRates"]["rates"]
    assert (rates["CNY"], rates["JPY"], rates["USD"], rates["HKD"]) == (7.0, 150.0, 1.0, 7.8)
    with pytest.raises(ValueError):
        service.set_prefilled_balance("ChatGPT", 1.0, "XXX")
    assert service.set_prefilled_balance("ChatGPT", None) == []


def test_billing_urls_point_cloud_providers_at_their_own_https_console():
    from urllib.parse import urlsplit

    from application.usage.summary import billing_urls
    from config.specs.llm import LLM_PROVIDER_SPECS

    urls = billing_urls()
    assert urls["ChatGPT"].startswith("https://platform.openai.com/")
    assert urls["fish-audio-cloud"].startswith("https://fish.audio/")
    assert "Ollama" not in urls  # local: nothing to pay
    for spec in LLM_PROVIDER_SPECS:
        if spec.billing_url:
            assert urlsplit(spec.billing_url).scheme == "https"
    summary = summarize_usage([], table=PriceTableDocument(entries=TABLE), book=UserPriceBook())
    assert summary["billingUrls"] == urls
