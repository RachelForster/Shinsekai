"""Payload normalization and sanitization helpers for plugin UI bridge routes."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sdk.exception import AppError
from sdk.lang import SUPPORTED_LANGS

__all__ = [
    "_ALLOWED_INSERT_MODES",
    "_ALLOWED_REFRESH_TARGETS",
    "_SECTION_PAGE_ALIASES",
    "_SUPPORTED_LOCALE_SET",
    "_normalize_callback_response",
    "_normalize_section_page",
    "_sanitized_extra",
    "_sanitized_i18n_message",
    "_sanitized_i18n_text",
    "_sanitized_input_insert_fields",
    "_sanitized_refresh",
]

_ALLOWED_INSERT_MODES = frozenset({"append", "prepend", "replace"})
_MAX_INSERT_TEXT_LEN = 4000

_ALLOWED_REFRESH_TARGETS = frozenset(
    {
        "agent",
        "api",
        "backgrounds",
        "character-relations",
        "characters",
        "chat",
        "config",
        "effects",
        "novel",
        "plugins",
        "sections",
        "sidebar-pages",
        "story-library",
        "system",
        "templates",
    }
)
_SECTION_PAGE_ALIASES = {
    "backgrounds": "background",
    "characters": "character",
    "effects": "effect",
    "templates": "template",
}
_SUPPORTED_LOCALE_SET = frozenset(SUPPORTED_LANGS)


def _sanitized_extra(raw: Any) -> dict[str, Any]:
    return dict(raw) if isinstance(raw, Mapping) else {}


def _sanitized_refresh(raw: Any) -> list[str]:
    if not isinstance(raw, (list, tuple, set)):
        return []
    seen: list[str] = []
    for item in raw:
        name = str(item or "").strip()
        if name in _ALLOWED_REFRESH_TARGETS and name not in seen:
            seen.append(name)
    return seen


def _strip_disallowed_ctrl(text: str) -> str:
    return "".join(
        ch for ch in text if (ord(ch) >= 32 or ch in {"\n", "\t"}) and ord(ch) != 127
    )


def _sanitized_i18n_text(
    raw: Any,
    *,
    max_len: int = 1000,
    preserve_whitespace: bool = False,
) -> dict[str, str]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, str] = {}
    for key, val in raw.items():
        lang = str(key or "").strip()
        if lang not in _SUPPORTED_LOCALE_SET or not isinstance(val, str):
            continue
        cleaned = _strip_disallowed_ctrl(val) if preserve_whitespace else val.strip()
        if cleaned:
            out[lang] = cleaned[:max_len]
    return out


def _sanitized_i18n_message(raw: Any) -> dict[str, str]:
    return _sanitized_i18n_text(raw, max_len=1000, preserve_whitespace=False)


def _normalize_section_page(page: str | None) -> str:
    raw = str(page or "").strip().lower()
    return _SECTION_PAGE_ALIASES.get(raw, raw)


def _normalize_callback_response(
    result: Any,
    *,
    default_kind: str = "success",
) -> tuple[str, str, dict[str, str], list[str], dict[str, Any]]:
    if isinstance(result, Mapping):
        kind = str(result.get("kind") or default_kind).strip()
        if kind not in {"error", "info", "success", "warning"}:
            kind = default_kind
        message = str(result.get("message") or "").strip()[:1000]
        i18n_message = _sanitized_i18n_message(result.get("i18nMessage"))
        refresh = _sanitized_refresh(result.get("refresh"))
        return kind, message, i18n_message, refresh, dict(result)
    message = str(result or "").strip()[:1000]
    return default_kind, message, {}, [], {}


def _invalid_insert_error() -> AppError:
    return AppError(
        "plugin_slot_invalid_insert_text",
        fallback_message="Invalid plugin input insertText",
        http_status=400,
    )


def _sanitized_input_insert_fields(
    slot: str,
    extra_dict: Mapping[str, Any],
) -> tuple[str | None, dict[str, str], str | None]:
    raw_insert_text = extra_dict.get("insertText")
    raw_i18n_insert = extra_dict.get("i18nInsertText")
    raw_insert_mode = extra_dict.get("insertMode")
    if raw_insert_text is None and raw_i18n_insert is None and raw_insert_mode is None:
        return None, {}, None
    if slot != "chat-input-actions":
        raise _invalid_insert_error()

    insert_text: str | None = None
    if raw_insert_text is not None:
        if not isinstance(raw_insert_text, str) or len(raw_insert_text) > _MAX_INSERT_TEXT_LEN:
            raise _invalid_insert_error()
        cleaned = _strip_disallowed_ctrl(raw_insert_text)[:_MAX_INSERT_TEXT_LEN]
        if cleaned:
            insert_text = cleaned

    i18n_insert: dict[str, str] = {}
    if raw_i18n_insert is not None:
        if not isinstance(raw_i18n_insert, Mapping):
            raise _invalid_insert_error()
        for key, val in raw_i18n_insert.items():
            lang = str(key or "").strip()
            if lang not in _SUPPORTED_LOCALE_SET:
                continue
            if not isinstance(val, str) or len(val) > _MAX_INSERT_TEXT_LEN:
                raise _invalid_insert_error()
            cleaned = _strip_disallowed_ctrl(val)[:_MAX_INSERT_TEXT_LEN]
            if cleaned:
                i18n_insert[lang] = cleaned

    insert_mode: str | None = None
    if raw_insert_mode is not None:
        if not isinstance(raw_insert_mode, str):
            raise _invalid_insert_error()
        mode = raw_insert_mode.strip()
        if mode not in _ALLOWED_INSERT_MODES:
            raise _invalid_insert_error()
        if insert_text is not None or i18n_insert:
            insert_mode = mode
    elif insert_text is not None or i18n_insert:
        insert_mode = "append"

    return insert_text, i18n_insert, insert_mode
