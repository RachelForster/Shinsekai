"""Tell a screenful of page text apart from a few subtitle lines."""

from __future__ import annotations

PAGE_TEXT_MAX_CHARS = 1200
PAGE_TEXT_MIN_LINES = 8


def is_page_text(text: str) -> bool:
    """Return True when recognized text covers a page (site, document, code) instead of subtitles."""
    return sum(1 for line in str(text or "").splitlines() if line.strip()) >= PAGE_TEXT_MIN_LINES
