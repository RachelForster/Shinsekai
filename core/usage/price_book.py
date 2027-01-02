"""The user's own prices, keyed by ``kind:provider:model``.

A user price always wins over the public table: it is how a relay's multiplier,
a regional price list or a model the table does not know gets priced.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from core.storage.codecs import PydanticJsonCodec
from core.storage.file_store import FileDocumentStore
from core.storage.layout import StorageLayout


class UserPrice(BaseModel):
    """Per million tokens (text, vision), ten thousand characters (speech) or image."""

    input: float | None = Field(default=None, ge=0)
    output: float | None = Field(default=None, ge=0)
    cached_input: float | None = Field(default=None, ge=0)
    cache_write: float | None = Field(default=None, ge=0)
    per_10k_characters: float | None = Field(default=None, ge=0)
    per_image: float | None = Field(default=None, ge=0)
    currency: str = "USD"


class UserPriceBook(BaseModel):
    prices: dict[str, UserPrice] = Field(default_factory=dict)
    balances: dict[str, PrefilledBalance] = Field(default_factory=dict)
    """Prefilled balances keyed by provider id, for providers that report none."""


class PrefilledBalance(BaseModel):
    """What the user says a provider account held at ``set_at``."""

    amount: float = Field(ge=0)
    currency: str = "USD"
    set_at: float = 0.0


def price_book_key(kind: str, provider: str, model: str) -> str:
    return f"{kind}:{provider}:{model}".strip()


def open_price_book_store(layout: StorageLayout) -> FileDocumentStore[UserPriceBook]:
    return FileDocumentStore(
        "settings.usage_prices",
        layout.config_file("usage_prices.json"),
        PydanticJsonCodec(UserPriceBook, exclude_none=True),
    )


__all__ = ["PrefilledBalance", "UserPrice", "UserPriceBook", "open_price_book_store", "price_book_key"]
