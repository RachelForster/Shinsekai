"""Pure transcript formatting and segment-merge helpers for StreamingASRController."""

from __future__ import annotations


def format_asr_piece(raw_text: str, language: str) -> str:
    """Normalize whitespace in a recognized speech segment for the configured language."""
    normalized_lang = str(language or "").strip().lower()
    if normalized_lang.startswith("en"):
        return str(raw_text or "").strip()
    return str(raw_text or "").replace(" ", "").strip()


def separator_for_language(language: str) -> str:
    """Return the segment join separator for the configured ASR language."""
    normalized_lang = str(language or "").strip().lower()
    return " " if normalized_lang.startswith("en") else "，"


def append_hold_piece(
    original_text: str,
    raw_text: str,
    language: str,
    *,
    is_partial: bool,
) -> tuple[str, str, bool]:
    """Append a hold-to-talk partial or segment-final piece.

    Returns ``(next_current, next_original, has_content)``.
    """
    piece = format_asr_piece(raw_text, language)
    if not piece:
        return "", original_text, False
    sep = separator_for_language(language) if original_text else ""
    next_current = f"{original_text}{sep}{piece}"
    next_original = next_current if not is_partial else original_text
    return next_current, next_original, True


def merge_final_piece(
    original_text: str,
    current_text: str,
    raw_text: str,
    language: str,
) -> tuple[str, str, str, bool]:
    """Merge a finalized utterance piece with accumulated hold/partial text.

    Returns ``(next_current, next_original, displayed, has_content)``.
    """
    final_piece = format_asr_piece(raw_text, language)
    if not final_piece:
        return current_text, original_text, "", False
    sep = separator_for_language(language) if original_text else ""
    built = f"{original_text}{sep}{final_piece}"
    stripped_current = current_text.strip()
    if stripped_current and (
        stripped_current == built.strip() or stripped_current.endswith(final_piece)
    ):
        next_current = current_text
        next_original = current_text
    else:
        next_current = built
        next_original = built
    return next_current, next_original, next_current.strip(), True
