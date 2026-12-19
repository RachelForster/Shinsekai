"""Pure helpers for OneBot 12 merged-forward (``shinsekai.forward``) IM segments."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

ONEBOT_FORWARD_SEGMENT_TYPE = "shinsekai.forward"
MAX_FORWARD_ITEMS = 100
MAX_FORWARD_DEPTH = 4
MAX_FORWARD_TITLE_CHARS = 120
MAX_FORWARD_ITEM_TEXT_CHARS = 2000


def normalize_forward_item(raw: Any, *, depth: int = 0) -> dict[str, Any] | None:
    """Normalize one forwarded message preview entry, preserving nested forwards."""
    if not isinstance(raw, Mapping):
        return None
    sender = str(raw.get("sender") or "").strip()[:80]
    text = str(raw.get("text") or "").strip()[:MAX_FORWARD_ITEM_TEXT_CHARS]
    nested: dict[str, Any] | None = None
    if depth < MAX_FORWARD_DEPTH and isinstance(raw.get("forward"), Mapping):
        nested = normalize_forward_segment_data(raw["forward"], depth=depth + 1)
    if nested is not None and not text:
        text = format_forward_alt(nested)
    if not text:
        return None
    entry: dict[str, Any] = {
        "sender": sender or "Unknown",
        "text": text,
    }
    raw_ts = raw.get("created_at")
    if isinstance(raw_ts, (int, float)) and raw_ts > 0:
        entry["created_at"] = int(raw_ts)
    if nested is not None:
        entry["forward"] = nested
    return entry


def normalize_forward_segment_data(raw: Any, *, depth: int = 0) -> dict[str, Any] | None:
    """Normalize ``shinsekai.forward`` segment payload dict recursively."""
    if not isinstance(raw, Mapping):
        return None
    raw_items = raw.get("items")
    if not isinstance(raw_items, Sequence) or isinstance(raw_items, (str, bytes)):
        return None
    items: list[dict[str, Any]] = []
    for entry in raw_items:
        normalized = normalize_forward_item(entry, depth=depth)
        if normalized is not None:
            items.append(normalized)
        if len(items) >= MAX_FORWARD_ITEMS:
            break
    if not items:
        return None
    title = str(raw.get("title") or "").strip()[:MAX_FORWARD_TITLE_CHARS] or "Chat History"
    data: dict[str, Any] = {"title": title, "items": items}
    source_tid = str(raw.get("source_thread_id") or "").strip()[:120]
    if source_tid:
        data["source_thread_id"] = source_tid
    return data


def make_forward_segment(
    title: str,
    items: Sequence[Mapping[str, Any]],
    *,
    source_thread_id: str = "",
) -> dict[str, Any]:
    """Construct a validated ``shinsekai.forward`` OneBot 12 segment."""
    payload: dict[str, Any] = {
        "title": str(title or "").strip()[:MAX_FORWARD_TITLE_CHARS] or "Chat History",
        "items": list(items),
    }
    if str(source_thread_id or "").strip():
        payload["source_thread_id"] = str(source_thread_id).strip()[:120]
    normalized = normalize_forward_segment_data(payload)
    if normalized is None:
        raise ValueError("Forward segment requires at least one non-empty item.")
    return {"type": ONEBOT_FORWARD_SEGMENT_TYPE, "data": normalized}


def find_forward_segment(segments: Sequence[Mapping[str, Any]]) -> dict[str, Any] | None:
    """Return the first ``shinsekai.forward`` segment from a sequence, if any."""
    for seg in segments:
        if (
            str(seg.get("type") or "").strip().lower() == ONEBOT_FORWARD_SEGMENT_TYPE
            and isinstance(seg.get("data"), Mapping)
        ):
            normalized = normalize_forward_segment_data(seg["data"])
            if normalized is not None:
                return {"type": ONEBOT_FORWARD_SEGMENT_TYPE, "data": normalized}
    return None


def format_forward_alt(data: Mapping[str, Any]) -> str:
    """Format compact ASCII-safe sidebar/alt preview text for a forward segment."""
    title = str(data.get("title") or "").strip()[:MAX_FORWARD_TITLE_CHARS] or "Chat History"
    return f"[Forward: {title}]"


def format_forward_for_llm(data: Mapping[str, Any], *, indent: int = 0) -> str:
    """Render full forwarded conversation lines (including nested forwards) for an LLM."""
    pad = " " * max(0, indent)
    title = str(data.get("title") or "").strip()[:MAX_FORWARD_TITLE_CHARS] or "Chat History"
    lines = [f"{pad}[Forwarded chat: {title}]"]
    raw_items = data.get("items") or ()
    for item in raw_items:
        if not isinstance(item, Mapping):
            continue
        sender = str(item.get("sender") or "Unknown").strip()
        nested = item.get("forward")
        if isinstance(nested, Mapping) and indent < MAX_FORWARD_DEPTH * 2:
            lines.append(f"{pad}{sender}:")
            lines.append(format_forward_for_llm(nested, indent=indent + 2))
            continue
        text = str(item.get("text") or "").strip()
        if text:
            lines.append(f"{pad}{sender}: {text}")
    return "\n".join(lines)


__all__ = [
    "MAX_FORWARD_DEPTH",
    "MAX_FORWARD_ITEMS",
    "ONEBOT_FORWARD_SEGMENT_TYPE",
    "find_forward_segment",
    "format_forward_alt",
    "format_forward_for_llm",
    "make_forward_segment",
    "normalize_forward_item",
    "normalize_forward_segment_data",
]
