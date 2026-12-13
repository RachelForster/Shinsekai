"""Classify stage busy messages so the frontend can style them without parsing text."""

from __future__ import annotations

BUSY_KINDS: frozenset[str] = frozenset({"reply", "voice", "media", "tool", "system", "error"})
DEFAULT_BUSY_KIND = "reply"


def normalize_busy_kind(kind: object) -> str:
    """Return a known busy kind, falling back to ``reply`` for missing or unknown values."""
    value = str(kind or "").strip().lower()
    return value if value in BUSY_KINDS else DEFAULT_BUSY_KIND
