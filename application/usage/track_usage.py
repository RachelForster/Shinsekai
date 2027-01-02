"""Reads the usage log, keeps the price table fresh and stores the user's prices."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import logging
import threading
import time
from typing import Any

from application.usage.summary import prefilled_balances, summarize_usage, user_prices_payload
from core.storage.layout import StorageLayout
from core.storage.stores import SqliteUsageStore
from core.usage.exchange_rates import (
    DISPLAY_CURRENCIES,
    EXCHANGE_RATE_MAX_AGE_SECONDS,
    ExchangeRateDocument,
    download_exchange_rates,
    open_exchange_rate_store,
)
from core.usage.price_book import (
    PrefilledBalance,
    UserPrice,
    UserPriceBook,
    open_price_book_store,
    price_book_key,
)
from core.usage.price_table import (
    PriceTableDocument,
    download_price_table,
    open_price_table_store,
    price_table_is_stale,
)

logger = logging.getLogger(__name__)


class UsageService:
    """One per bridge process; safe to call from request threads."""

    def __init__(
        self,
        layout: StorageLayout,
        usage_store: SqliteUsageStore,
        *,
        download: Callable[[], PriceTableDocument] = download_price_table,
        download_rates: Callable[[], ExchangeRateDocument] = download_exchange_rates,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._usage = usage_store
        self._table_store = open_price_table_store(layout)
        self._book_store = open_price_book_store(layout)
        self._download = download
        self._rate_store = open_exchange_rate_store(layout)
        self._download_rates = download_rates
        self._clock = clock
        self._balance_lock = threading.Lock()
        self._balance_revision = None
        self._balance_rows: list[dict[str, Any]] = []
        self._refresh_lock = threading.Lock()
        self._refreshing = False

    def summary(
        self, *, since: float = 0.0, until: float | None = None,
        cast_key: str | None = None, cast_label: str = "", current_chat: bool = False,
    ) -> dict[str, Any]:
        table = self._table_store.get()
        rates = self._rate_store.get()
        now = self._clock()
        if price_table_is_stale(table, now=now) or now - rates.fetched_at > EXCHANGE_RATE_MAX_AGE_SECONDS:
            self._refresh_in_background()
        book = self._book_store.get()
        # An unknown chat has no attributable rows. Never silently substitute the global ledger.
        events = [] if current_chat and not cast_key else self._usage.events(
            since=since, until=until, cast_key=cast_key,
        )
        payload = summarize_usage(events, table=table, book=book)
        payload["castLabel"] = cast_label
        payload["castKey"] = cast_key
        if not current_chat:
            payload["casts"] = self._usage.casts()
            if not cast_key:
                payload["prefilled"] = self.prefilled_balances() if book.balances else []
        payload["since"] = since
        payload["userPrices"] = user_prices_payload(book)
        payload["priceTable"]["refreshing"] = self._refreshing
        payload["exchangeRates"] = {
            "base": "USD",
            "rates": {currency: rates.rates[currency] for currency in DISPLAY_CURRENCIES if currency in rates.rates},
            "fetchedAt": rates.fetched_at,
            "fallback": rates.fallback,
        }
        return payload

    def prefilled_balances(self) -> list[dict[str, Any]]:
        """Each prefilled balance minus what was spent since it was entered."""
        # Multiple panels poll every five seconds. Reprice the retained history only on change.
        with self._balance_lock:
            revision = (self._book_store.revision, self._table_store.revision,
                        self._rate_store.revision, self._usage.ledger_revision())
            if revision != self._balance_revision:
                book = self._book_store.get()
                self._balance_rows = prefilled_balances(
                    self._usage.events(),
                    table=self._table_store.get(),
                    book=book,
                    rates=self._rate_store.get().rates,
                ) if book.balances else []
                self._balance_revision = revision
            return [row.copy() for row in self._balance_rows]

    def set_prefilled_balance(self, provider: str, amount: float | None, currency: str = "USD") -> list[dict[str, Any]]:
        """Save (or, with ``None``, remove) the balance the user entered for ``provider``."""
        code = str(currency or "").strip().upper()
        if amount is not None and code not in DISPLAY_CURRENCIES:
            raise ValueError("Unsupported currency")
        entry = None if amount is None else PrefilledBalance(amount=amount, currency=code, set_at=self._clock())

        def mutate(book: UserPriceBook) -> UserPriceBook:
            if entry is None:
                book.balances.pop(provider, None)
            else:
                book.balances[provider] = entry
            return book

        self._book_store.update(mutate)
        return self.prefilled_balances()

    def refresh_price_table(self) -> dict[str, Any]:
        """Download the table now; raises when every source fails."""
        with self._refresh_lock:
            self._refresh_rates()
            document = self._download()
            self._table_store.save(document)
        return {"fetchedAt": document.fetched_at, "sourceUrl": document.source_url, "models": len(document.entries)}

    def _refresh_rates(self) -> None:
        try:
            self._rate_store.save(self._download_rates())
        except Exception as exc:  # noqa: BLE001 - the previous (or built-in) rates keep working
            logger.info(
                "Exchange rate refresh failed",
                extra={"event": "usage.exchange_rates.refresh_failed", "error_type": type(exc).__name__},
            )

    def _refresh_in_background(self) -> None:
        if self._refreshing:
            return
        self._refreshing = True

        def run() -> None:
            try:
                self.refresh_price_table()
            except Exception as exc:  # noqa: BLE001 - offline is normal; the old table keeps working
                logger.info(
                    "Price table refresh failed",
                    extra={"event": "usage.price_table.refresh_failed", "error_type": type(exc).__name__},
                )
            finally:
                self._refreshing = False

        threading.Thread(target=run, name="usage-price-table", daemon=True).start()

    def set_user_price(self, kind: str, provider: str, model: str, price: Mapping[str, Any] | None) -> dict[str, Any]:
        """Save (or, with ``None``, remove) the user's price for one model."""
        key = price_book_key(kind, provider, model)
        entry = UserPrice.model_validate(dict(price)) if price is not None else None

        def mutate(book: UserPriceBook) -> UserPriceBook:
            if entry is None:
                book.prices.pop(key, None)
            else:
                book.prices[key] = entry
            return book

        return dict(user_prices_payload(self._book_store.update(mutate)))

    def clear(self) -> int:
        return self._usage.clear()




_SERVICE_ATTR = "_usage_service"
_service_lock = threading.Lock()


def usage_service_for(stores: Any) -> UsageService:
    """The process-wide service bound to ``stores`` (an ``AppStores``)."""
    with _service_lock:
        service = getattr(stores, _SERVICE_ATTR, None)
        if service is None:
            service = UsageService(stores.layout, stores.usage)
            setattr(stores, _SERVICE_ATTR, service)
        return service


__all__ = ["UsageService", "usage_service_for"]
