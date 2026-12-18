"""Ask a provider how much credit an API key has left.

Only providers whose normal inference key can read a balance are covered; the
``balance_api`` field of a provider spec names which lookup applies. OpenAI,
Anthropic, Gemini, DashScope, Volcengine, Zhipu, Groq and MiniMax offer nothing
of the kind to an inference key.

``relay`` is the OpenAI-dashboard emulation of one-api / new-api style relays.
Its figures are in whatever unit the relay operator configured (USD, CNY or raw
quota), so they are returned without a currency.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

import requests

BALANCE_TIMEOUT_SECONDS = 12
RELAY_UNLIMITED_QUOTA = 100_000_000

HttpGetJson = Callable[[str, Mapping[str, str]], Any]


@dataclass(frozen=True, slots=True)
class Balance:
    """What a key has left. ``unit`` is a currency code, ``characters`` or ``""`` (unknown)."""

    remaining: float | None = None
    used: float | None = None
    limit: float | None = None
    unit: str = ""
    unlimited: bool = False


def _http_get_json(url: str, headers: Mapping[str, str]) -> Any:
    response = requests.get(url, headers=dict(headers), timeout=BALANCE_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _origin(base_url: str, fallback: str) -> str:
    parts = urlsplit(str(base_url or "").strip() or fallback)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        parts = urlsplit(fallback)
    return f"{parts.scheme}://{parts.netloc}"


def _bearer(api_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {api_key}"}


def _deepseek(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    data = get(f"{_origin(base_url, 'https://api.deepseek.com')}/user/balance", _bearer(api_key))
    infos = data.get("balance_infos") or []
    info = infos[0] if infos else {}
    return Balance(remaining=_number(info.get("total_balance")), unit=str(info.get("currency") or ""))


def _openrouter(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    data = get(f"{_origin(base_url, 'https://openrouter.ai')}/api/v1/key", _bearer(api_key)).get("data") or {}
    limit = _number(data.get("limit"))
    return Balance(
        remaining=_number(data.get("limit_remaining")),
        used=_number(data.get("usage")),
        limit=limit,
        unit="USD",
        unlimited=limit is None,
    )


def _siliconflow(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    data = get(f"{_origin(base_url, 'https://api.siliconflow.cn')}/v1/user/info", _bearer(api_key)).get("data") or {}
    host = urlsplit(_origin(base_url, "https://api.siliconflow.cn")).hostname or ""
    return Balance(remaining=_number(data.get("totalBalance")), unit="USD" if host.endswith(".com") else "CNY")


def _moonshot(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    origin = _origin(base_url, "https://api.moonshot.cn")
    data = get(f"{origin}/v1/users/me/balance", _bearer(api_key)).get("data") or {}
    host = urlsplit(origin).hostname or ""
    return Balance(remaining=_number(data.get("available_balance")), unit="USD" if host.endswith(".ai") else "CNY")


def _elevenlabs(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    data = get(f"{_origin(base_url, 'https://api.elevenlabs.io')}/v1/user/subscription", {"xi-api-key": api_key})
    used, limit = _number(data.get("character_count")), _number(data.get("character_limit"))
    remaining = None if used is None or limit is None else max(0.0, limit - used)
    return Balance(remaining=remaining, used=used, limit=limit, unit="characters")


def _fish_audio(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    data = get(f"{_origin(base_url, 'https://api.fish.audio')}/wallet/self/api-credit", _bearer(api_key))
    return Balance(remaining=_number(data.get("credit")), unit="USD")


def _relay(base_url: str, api_key: str, get: HttpGetJson) -> Balance:
    origin = _origin(base_url, "")
    subscription = get(f"{origin}/v1/dashboard/billing/subscription", _bearer(api_key))
    if not isinstance(subscription, Mapping) or subscription.get("error"):
        raise ValueError("relay does not report a balance")
    limit = _number(subscription.get("hard_limit_usd"))
    if limit is None:
        raise ValueError("relay does not report a balance")
    usage = get(f"{origin}/v1/dashboard/billing/usage", _bearer(api_key))
    total = _number(usage.get("total_usage")) if isinstance(usage, Mapping) else None
    used = None if total is None else total / 100
    unlimited = limit >= RELAY_UNLIMITED_QUOTA
    remaining = None if used is None or unlimited else limit - used
    return Balance(remaining=remaining, used=used, limit=None if unlimited else limit, unlimited=unlimited)


BALANCE_APIS: dict[str, Callable[[str, str, HttpGetJson], Balance]] = {
    "deepseek": _deepseek,
    "openrouter": _openrouter,
    "siliconflow": _siliconflow,
    "moonshot": _moonshot,
    "elevenlabs": _elevenlabs,
    "fish_audio": _fish_audio,
    "relay": _relay,
}


def query_balance(
    api: str, *, base_url: str, api_key: str, http_get_json: HttpGetJson = _http_get_json
) -> Balance:
    """Look the balance up; raises when the lookup is unknown or the provider refuses."""
    lookup = BALANCE_APIS.get(api)
    if lookup is None:
        raise KeyError(api)
    if not str(api_key or "").strip():
        raise ValueError("api key is empty")
    return lookup(str(base_url or ""), str(api_key).strip(), http_get_json)


__all__ = ["BALANCE_APIS", "Balance", "query_balance"]
