"""Pure parser and formatter for SillyTavern World Info and CCv2/CCv3 Lorebook JSON."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
import re
from typing import Any

_MACRO_PATTERN = re.compile(r"\{\{char\}\}|<char>|<bot>", re.IGNORECASE)
_CHAT_HISTORY_KEYS = frozenset({"messages", "history", "historyEntries", "branches"})
_LOREBOOK_METADATA_KEYS = frozenset(
    {
        "spec",
        "scan_depth",
        "scanDepth",
        "token_budget",
        "tokenBudget",
        "recursive_scanning",
        "recursiveScanning",
        "extensions",
    }
)
_LOREBOOK_ENTRY_SIGNAL_KEYS = frozenset(
    {
        "key",
        "keys",
        "keysecondary",
        "secondary_keys",
        "uid",
        "constant",
        "insertion_order",
        "order",
        "selective",
        "disable",
        "enabled",
        "comment",
    }
)


@dataclass(frozen=True, slots=True)
class LorebookEntry:
    """Normalized single World Info / Lorebook entry."""

    keys: tuple[str, ...]
    secondary_keys: tuple[str, ...]
    content: str
    comment: str = ""
    name: str = ""
    enabled: bool = True
    constant: bool = False
    insertion_order: int = 0
    uid: str = ""


@dataclass(frozen=True, slots=True)
class ParsedLorebook:
    """Parsed lorebook metadata and active non-empty entries."""

    name: str
    description: str
    entries: tuple[LorebookEntry, ...]
    skipped_disabled: int = 0
    skipped_empty: int = 0


def substitute_card_macros(text: str, *, char_name: str) -> str:
    """Replace ``{{char}}``, ``<char>``, and ``<bot>`` placeholders with ``char_name``."""
    clean_name = str(char_name or "").strip()
    if not clean_name or not text:
        return text
    return _MACRO_PATTERN.sub(lambda _match: clean_name, text)


def _normalize_key_list(raw: Any) -> tuple[str, ...]:
    if raw is None:
        return ()
    if isinstance(raw, str):
        candidates = raw.split(",")
    elif isinstance(raw, (list, tuple, set)):
        candidates = [str(item or "") for item in raw]
    else:
        return ()

    normalized: list[str] = []
    seen: set[str] = set()
    for item in candidates:
        cleaned = str(item or "").strip()
        if not cleaned:
            continue
        folded = cleaned.casefold()
        if folded in seen:
            continue
        seen.add(folded)
        normalized.append(cleaned)
    return tuple(normalized)


def _looks_like_lorebook_entry(entry: Any) -> bool:
    if not isinstance(entry, Mapping):
        return False
    has_content = isinstance(entry.get("content"), str) or isinstance(entry.get("entry"), str)
    if not has_content:
        return False
    return bool(set(entry.keys()) & _LOREBOOK_ENTRY_SIGNAL_KEYS)


def _unwrap_lorebook_container(payload: Mapping[str, Any]) -> Mapping[str, Any]:
    spec = str(payload.get("spec") or "").strip().lower()
    data = payload.get("data")
    if spec.startswith("lorebook") and isinstance(data, Mapping) and "entries" in data:
        return data
    return payload


def is_lorebook_payload(payload: Any) -> bool:
    """Return True when ``payload`` matches SillyTavern World Info or CCv2/CCv3 Lorebook JSON."""
    if not isinstance(payload, Mapping):
        return False
    spec = str(payload.get("spec") or "").strip().lower()
    if spec.startswith("lorebook") and isinstance(payload.get("data"), Mapping):
        data = payload["data"]
        return isinstance(data.get("entries"), (Mapping, list))

    if any(key in payload for key in _CHAT_HISTORY_KEYS):
        return False
    if "entries" not in payload:
        return False

    entries = payload.get("entries")
    if isinstance(entries, Mapping):
        values = [item for item in entries.values() if isinstance(item, Mapping)]
        if values:
            return any(_looks_like_lorebook_entry(item) for item in values)
        if len(entries) == 0:
            return bool(set(payload.keys()) & _LOREBOOK_METADATA_KEYS) or isinstance(payload.get("name"), str)
        return False

    if isinstance(entries, list):
        if entries:
            return any(_looks_like_lorebook_entry(item) for item in entries)
        return bool(set(payload.keys()) & _LOREBOOK_METADATA_KEYS) or isinstance(payload.get("name"), str)

    return False


def _ordered_raw_entries(raw_entries: Any) -> list[Any]:
    if isinstance(raw_entries, list):
        return raw_entries
    if not isinstance(raw_entries, Mapping):
        return []
    keys = list(raw_entries.keys())
    if keys and all(_is_int_key(key) for key in keys):
        return [raw_entries[key] for key in sorted(keys, key=lambda item: (int(str(item)), str(item)))]
    return list(raw_entries.values())


def _is_int_key(value: Any) -> bool:
    try:
        int(str(value).strip())
        return True
    except (TypeError, ValueError):
        return False


def _coerce_int(value: Any, default: int = 0) -> int:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def parse_lorebook_payload(payload: Any, *, fallback_name: str = "") -> ParsedLorebook:
    """Parse a SillyTavern World Info or CCv2/CCv3 Lorebook dict into normalized entries."""
    if not isinstance(payload, Mapping):
        raise ValueError("lorebook payload must be a JSON object")
    book = _unwrap_lorebook_container(payload)
    name = str(book.get("name") or fallback_name or "").strip()
    description = str(book.get("description") or "").strip()

    parsed_entries: list[LorebookEntry] = []
    skipped_disabled = 0
    skipped_empty = 0

    for raw_entry in _ordered_raw_entries(book.get("entries")):
        if not isinstance(raw_entry, Mapping):
            continue
        if raw_entry.get("enabled") is False or raw_entry.get("disable") is True:
            skipped_disabled += 1
            continue
        raw_content = raw_entry.get("content")
        if not isinstance(raw_content, str):
            raw_content = raw_entry.get("entry") if isinstance(raw_entry.get("entry"), str) else ""
        content = raw_content.strip()
        if not content:
            skipped_empty += 1
            continue

        raw_keys = raw_entry["keys"] if raw_entry.get("keys") is not None else raw_entry.get("key")
        raw_secondary = (
            raw_entry["secondary_keys"]
            if raw_entry.get("secondary_keys") is not None
            else raw_entry.get("keysecondary")
        )
        raw_order = (
            raw_entry.get("insertion_order")
            if raw_entry.get("insertion_order") is not None
            else raw_entry.get("order")
        )
        raw_uid = raw_entry.get("uid") if raw_entry.get("uid") is not None else raw_entry.get("id")

        parsed_entries.append(
            LorebookEntry(
                keys=_normalize_key_list(raw_keys),
                secondary_keys=_normalize_key_list(raw_secondary),
                content=content,
                comment=str(raw_entry.get("comment") or "").strip(),
                name=str(raw_entry.get("name") or "").strip(),
                enabled=True,
                constant=bool(raw_entry.get("constant", False)),
                insertion_order=_coerce_int(raw_order, 0),
                uid="" if raw_uid is None else str(raw_uid).strip(),
            )
        )

    return ParsedLorebook(
        name=name,
        description=description,
        entries=tuple(parsed_entries),
        skipped_disabled=skipped_disabled,
        skipped_empty=skipped_empty,
    )


def extract_lorebook_from_payload(payload: Any, *, fallback_name: str = "") -> ParsedLorebook | None:
    """Extract a Lorebook from standalone World Info JSON or a card JSON with ``character_book``."""
    if is_lorebook_payload(payload):
        return parse_lorebook_payload(payload, fallback_name=fallback_name)
    if not isinstance(payload, Mapping):
        return None
    data_node = payload.get("data") if isinstance(payload.get("data"), Mapping) else None
    book = (
        data_node.get("character_book")
        if data_node is not None and data_node.get("character_book") is not None
        else payload.get("character_book")
    )
    if not isinstance(book, Mapping) or not is_lorebook_payload(book):
        return None
    card_name = str(
        (data_node.get("name") if data_node is not None else None) or payload.get("name") or ""
    ).strip()
    derived_name = f"{card_name} Lorebook" if card_name else fallback_name
    return parse_lorebook_payload(book, fallback_name=derived_name)


def format_lorebook_entry(entry: LorebookEntry, *, char_name: str = "") -> str:
    """Format a Lorebook entry with keywords preserved for semantic and keyword search."""
    content = substitute_card_macros(entry.content, char_name=char_name).strip()
    if not content:
        return ""
    all_keys: list[str] = []
    seen: set[str] = set()
    for raw_key in (*entry.keys, *entry.secondary_keys):
        substituted = substitute_card_macros(raw_key, char_name=char_name).strip()
        if not substituted:
            continue
        folded = substituted.casefold()
        if folded in seen:
            continue
        seen.add(folded)
        all_keys.append(substituted)

    raw_title = (entry.name or entry.comment).strip()
    title = substitute_card_macros(raw_title, char_name=char_name).strip() if raw_title else ""
    distinct_title = title if title and title.casefold() not in seen else ""

    if distinct_title and all_keys:
        return f"[{distinct_title}] ({', '.join(all_keys)})\n{content}"
    if all_keys:
        return f"[{', '.join(all_keys)}]\n{content}"
    if distinct_title:
        return f"[{distinct_title}]\n{content}"
    return content


__all__ = [
    "LorebookEntry",
    "ParsedLorebook",
    "extract_lorebook_from_payload",
    "format_lorebook_entry",
    "is_lorebook_payload",
    "parse_lorebook_payload",
    "substitute_card_macros",
]
