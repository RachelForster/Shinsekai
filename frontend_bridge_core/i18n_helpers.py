from __future__ import annotations

from collections.abc import Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator, TypeVar

from frontend_bridge_core.bridge_i18n_fallbacks import (
    BRIDGE_ERROR_FALLBACKS,
    BRIDGE_TASK_FALLBACKS,
    BRIDGE_TASK_KEY_PREFIX,
    format_bridge_fallback,
)
from i18n import bind_language, current_language, normalize_lang, tr_in_bundle

E = TypeVar("E", bound=Exception)

_ACTIVE_BRIDGE_STATE: ContextVar[Any] = ContextVar("_ACTIVE_BRIDGE_STATE", default=None)


@contextmanager
def bind_bridge_state(state: Any) -> Iterator[None]:
    """Bind BridgeState for nested helper functions that preserve legacy signatures."""
    if state is None:
        yield
        return
    token = _ACTIVE_BRIDGE_STATE.set(state)
    try:
        with bind_language(bridge_locale(state)):
            yield
    finally:
        _ACTIVE_BRIDGE_STATE.reset(token)


def bridge_locale(state: Any = None) -> str:
    """Resolve the active UI language from BridgeState or process i18n context."""
    resolved_state = state if state is not None else _ACTIVE_BRIDGE_STATE.get()
    if resolved_state is not None:
        stores = getattr(resolved_state, "stores", None)
        if stores is not None:
            try:
                raw = str(
                    getattr(stores.system_settings.get(), "ui_language", "") or ""
                ).strip()
                if raw:
                    return normalize_lang(raw)
            except Exception:
                pass
        cfg_mgr = getattr(resolved_state, "config_manager", None)
        cfg = getattr(cfg_mgr, "config", None)
        sys_cfg = getattr(cfg, "system_config", None)
        raw = str(getattr(sys_cfg, "ui_language", "") or "").strip()
        if raw:
            return normalize_lang(raw)
    return current_language()


def bridge_tr(state: Any, key: str, **params: Any) -> str:
    """Translate a bridge UI/task/error message under the active UI language."""
    full_key = key if key.startswith("bridge.") else f"bridge.{key}"
    return tr_in_bundle(full_key, bridge_locale(state), **params)


def bridge_error(
    exc_cls: type[E],
    state: Any,
    code: str,
    *,
    key: str | None = None,
    **params: Any,
) -> E:
    """Instantiate ``exc_cls`` with structured ``errorCode``/``errorParams`` and an English fallback."""
    if key:
        message = bridge_tr(state, key, **params)
    else:
        message = format_bridge_fallback(BRIDGE_ERROR_FALLBACKS, code, params)
    exc = exc_cls(message)
    setattr(exc, "error_code", code)
    if params:
        setattr(exc, "error_params", dict(params))
    return exc


def _normalize_bridge_task_key(key: str) -> tuple[str, str]:
    short = key[len(BRIDGE_TASK_KEY_PREFIX) :] if key.startswith(BRIDGE_TASK_KEY_PREFIX) else key
    full = key if key.startswith(BRIDGE_TASK_KEY_PREFIX) else f"{BRIDGE_TASK_KEY_PREFIX}{short}"
    return short, full


def bridge_task_fields(
    title_key: str,
    message_key: str,
    *,
    title_params: Mapping[str, Any] | None = None,
    message_params: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Build ``TaskResponse`` title/message fields carrying frontend ``task.bridge.*`` keys."""
    short_title, full_title = _normalize_bridge_task_key(title_key)
    short_msg, full_msg = _normalize_bridge_task_key(message_key)
    fields: dict[str, Any] = {
        "title": format_bridge_fallback(BRIDGE_TASK_FALLBACKS, short_title, title_params),
        "message": format_bridge_fallback(BRIDGE_TASK_FALLBACKS, short_msg, message_params),
        "title_key": full_title,
        "message_key": full_msg,
    }
    if title_params:
        fields["title_params"] = dict(title_params)
    if message_params:
        fields["message_params"] = dict(message_params)
    return fields


def bridge_task_message(message_key: str, **params: Any) -> dict[str, Any]:
    """Build ``_update_task`` / result payload fields carrying a frontend ``task.bridge.*`` key."""
    short_msg, full_msg = _normalize_bridge_task_key(message_key)
    payload: dict[str, Any] = {
        "message": format_bridge_fallback(BRIDGE_TASK_FALLBACKS, short_msg, params),
        "messageKey": full_msg,
    }
    if params:
        payload["messageParams"] = dict(params)
    return payload
