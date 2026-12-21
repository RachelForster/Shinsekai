"""HTTP bridge routes for AI usage, cost and provider balances (/api/usage/*)."""

from __future__ import annotations

from application.usage import query_configured_balances, usage_service_for
from application.usage.cast import cast_identity
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, JsonResponse, Route

_PRICE_FIELDS = frozenset(
    {"input", "output", "cached_input", "cache_write", "per_10k_characters", "per_image", "currency"}
)
_KINDS = frozenset({"llm", "tts", "t2i", "vision"})


def _service(request: ApiRequest):
    stores = getattr(request.state, "stores", None)
    if stores is None or getattr(stores, "usage", None) is None:
        raise ValueError("Usage store is not available")
    return usage_service_for(stores)


def _query_float(request: ApiRequest, name: str) -> float | None:
    values = request.query.get(name) or []
    if not values or not str(values[0]).strip():
        return None
    value = float(values[0])
    if value != value or value < 0:
        raise ValueError(f"Invalid {name}")
    return value


def _summary(request: ApiRequest):
    current_chat = request.query.get("scope") == ["chat"]
    key = (request.query.get("cast") or [None])[0]
    label = ""
    if current_chat:
        session = getattr(request.state, "chat_session", None) or {}
        names = session.get("usageCast", [session.get("characterName")])
        key, label = cast_identity(request.state.config_manager, names or [], session.get("playerCharacter"))
    return JsonResponse(_service(request).summary(
        since=_query_float(request, "since") or 0.0, until=_query_float(request, "until"),
        cast_key=key, cast_label=label, current_chat=current_chat,
    ))


def _balances(request: ApiRequest):
    return JsonResponse(
        {
            "balances": query_configured_balances(request.state.config_manager.config.api_config),
            "prefilled": _service(request).prefilled_balances(),
        }
    )


def _prefilled(request: ApiRequest):
    return JsonResponse({"prefilled": _service(request).prefilled_balances()})


def _set_prefilled(request: ApiRequest):
    body = request.body
    provider = str(body.get("provider") or "").strip()
    amount = body.get("amount")
    if not provider or len(provider) > 120:
        raise ValueError("Invalid provider")
    if amount is not None and (isinstance(amount, bool) or not isinstance(amount, (int, float)) or not 0 <= amount < 1e12):
        raise ValueError("Invalid amount")
    prefilled = _service(request).set_prefilled_balance(provider, amount, str(body.get("currency") or "USD"))
    return JsonResponse({"prefilled": prefilled})


def _refresh_prices(request: ApiRequest):
    try:
        return JsonResponse({"ok": True, "priceTable": _service(request).refresh_price_table()})
    except RuntimeError:
        return JsonResponse({"ok": False, "errorCode": "usage.priceTableUnreachable"})


def _set_price(request: ApiRequest):
    body = request.body
    kind, provider, model = (str(body.get(name) or "").strip() for name in ("kind", "provider", "model"))
    if kind not in _KINDS or not provider or len(provider) > 120 or len(model) > 200:
        raise ValueError("Invalid price target")
    price = body.get("price")
    if price is not None and (not isinstance(price, dict) or set(price) - _PRICE_FIELDS):
        raise ValueError("Invalid price fields")
    return JsonResponse({"userPrices": _service(request).set_user_price(kind, provider, model, price)})


def _clear(request: ApiRequest):
    return JsonResponse({"removed": _service(request).clear()})


USAGE_ROUTES = (
    Route(frozenset({"GET"}), "/api/usage/summary", _summary, BodyKind.NONE, "usage.summary"),
    Route(frozenset({"GET"}), "/api/usage/balances", _balances, BodyKind.NONE, "usage.balances"),
    Route(frozenset({"GET"}), "/api/usage/balances/prefilled", _prefilled, BodyKind.NONE, "usage.prefilled"),
    Route(frozenset({"POST"}), "/api/usage/balances/prefilled", _set_prefilled, name="usage.prefilled.set"),
    Route(frozenset({"POST"}), "/api/usage/prices/refresh", _refresh_prices, name="usage.prices.refresh"),
    Route(frozenset({"POST"}), "/api/usage/prices", _set_price, name="usage.prices.set"),
    Route(frozenset({"POST"}), "/api/usage/clear", _clear, name="usage.clear"),
)
