"""Balance of every configured provider key that can report one."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import logging
from typing import Any
from urllib.parse import urlsplit

from config.providers.llm import resolve_llm_base_url
from config.providers.tts_cloud import resolve_cloud_tts_api_key, resolve_cloud_tts_base_url
from config.specs.llm import LLM_PROVIDER_SPECS
from config.specs.tts import get_tts_provider_spec
from core.usage.balance import Balance, query_balance
from sdk.adapters.usage import USAGE_KIND_LLM, USAGE_KIND_TTS

logger = logging.getLogger(__name__)

STATUS_OK = "ok"
STATUS_UNSUPPORTED = "unsupported"
STATUS_FAILED = "failed"
_MAX_WORKERS = 6
RELAY_BALANCE_API = "relay"

BalanceQuery = Callable[..., Balance]


@dataclass(frozen=True, slots=True)
class _Target:
    kind: str
    provider: str
    api: str
    base_url: str
    api_key: str
    relay: bool


def _host_of(url: str) -> str:
    try:
        return (urlsplit(str(url or "")).hostname or "").lower()
    except ValueError:
        return ""


def _target(kind: str, provider: str, api: str, base_url: str, default_url: str, api_key: str) -> _Target:
    relay = bool(_host_of(base_url)) and _host_of(base_url) != _host_of(default_url)
    # A key pointed at another host is a relay key: the provider's own lookup would not know it.
    return _Target(kind, provider, RELAY_BALANCE_API if relay else api, base_url, api_key, relay)


def _targets(api_config: Any) -> list[_Target]:
    targets: list[_Target] = []
    keys = getattr(api_config, "llm_api_key", None) or {}
    for spec in LLM_PROVIDER_SPECS:
        api_key = str(keys.get(spec.id) or "").strip()
        if not api_key or not spec.requires_api_key:
            continue
        base_url = resolve_llm_base_url(api_config, spec.id)
        targets.append(_target(USAGE_KIND_LLM, spec.id, spec.balance_api, base_url, spec.default_base_url, api_key))
    tts_spec = get_tts_provider_spec(str(getattr(api_config, "tts_provider", "") or ""))
    if tts_spec is not None and tts_spec.is_backend_cloud:
        api_key = resolve_cloud_tts_api_key(api_config, tts_spec.id)
        if api_key:
            base_url = resolve_cloud_tts_base_url(api_config, tts_spec.id)
            targets.append(
                _target(
                    USAGE_KIND_TTS, tts_spec.id, tts_spec.balance_api, base_url, tts_spec.default_cloud_base_url, api_key
                )
            )
    return targets


def _lookup(target: _Target, query: BalanceQuery) -> dict[str, Any]:
    payload: dict[str, Any] = {"kind": target.kind, "provider": target.provider, "relay": target.relay}
    if not target.api:
        return {**payload, "status": STATUS_UNSUPPORTED}
    try:
        balance = query(target.api, base_url=target.base_url, api_key=target.api_key)
    except Exception as exc:  # noqa: BLE001 - one provider failing must not hide the others
        # Never log the exception text: a transport error can echo the request URL or headers.
        logger.info(
            "Balance lookup failed",
            extra={"event": "usage.balance.failed", "provider": target.provider, "error_type": type(exc).__name__},
        )
        status = STATUS_UNSUPPORTED if target.relay else STATUS_FAILED
        return {**payload, "status": status}
    return {
        **payload,
        "status": STATUS_OK,
        "remaining": balance.remaining,
        "used": balance.used,
        "limit": balance.limit,
        "unit": balance.unit,
        "unlimited": balance.unlimited,
    }


def query_configured_balances(api_config: Any, *, query: BalanceQuery = query_balance) -> list[dict[str, Any]]:
    """One entry per provider with a saved key; key values never leave this function."""
    targets = _targets(api_config)
    if not targets:
        return []
    with ThreadPoolExecutor(max_workers=min(_MAX_WORKERS, len(targets))) as pool:
        return list(pool.map(lambda target: _lookup(target, query), targets))


__all__ = ["STATUS_FAILED", "STATUS_OK", "STATUS_UNSUPPORTED", "query_configured_balances"]
