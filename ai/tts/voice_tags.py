"""Helpers for inline bracketed TTS voice tags (e.g. ``[laugh]``, ``[soft whisper]``)."""

from __future__ import annotations

import re
from collections.abc import Iterable

INLINE_VOICE_TAG_RE = re.compile(r"\[[^\[\]\r\n]{1,80}\](?!\()")
_SENTENCE_SPLIT_PUNCT = frozenset("。！？，、；：.!?,;:")


def strip_inline_voice_tags(text: str) -> str:
    """Remove inline bracket voice cues while preserving Markdown ``[label](url)`` links."""
    cleaned = INLINE_VOICE_TAG_RE.sub(" ", str(text or ""))
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def keep_known_inline_voice_tags(text: str, known_tags: Iterable[str], *, keep_tags: bool = True) -> str:
    """Keep only ``known_tags`` (matched case- and spacing-insensitively, written canonically) and drop every other ``[...]``.

    With ``keep_tags`` off every tag is dropped. Markdown links ``[label](url)`` are left alone.
    """
    known = {_normalized_tag(tag) for tag in known_tags}

    def replace(match: re.Match[str]) -> str:
        tag = _normalized_tag(match.group(0)[1:-1])
        return f"[{tag}]" if keep_tags and tag in known else " "

    cleaned = INLINE_VOICE_TAG_RE.sub(replace, str(text or ""))
    return re.sub(r"[ \t]{2,}", " ", cleaned).strip()


def _normalized_tag(inner: str) -> str:
    return re.sub(r"\s+", " ", str(inner or "").strip().lower())


def split_tts_sentences_preserving_tags(text: str, max_length: int) -> list[str]:
    """Split speech text into length-bounded chunks without cutting inside ``[...]`` tags."""
    raw = str(text or "")
    pieces: list[str] = []
    buf: list[str] = []
    bracket_depth = 0
    for ch in raw:
        buf.append(ch)
        if ch == "[":
            bracket_depth += 1
        elif ch == "]" and bracket_depth > 0:
            bracket_depth -= 1
        elif bracket_depth == 0 and ch in _SENTENCE_SPLIT_PUNCT:
            piece = "".join(buf).strip()
            if piece:
                pieces.append(piece)
            buf.clear()
    tail = "".join(buf).strip()
    if tail:
        pieces.append(tail)

    sentences: list[str] = []
    current = ""
    limit = int(max_length)
    for piece in pieces:
        if not current:
            current = piece
        elif len(current) + len(piece) <= limit:
            current += piece
        else:
            sentences.append(current)
            current = piece
    if current:
        sentences.append(current)
    return sentences


__all__ = [
    "INLINE_VOICE_TAG_RE",
    "keep_known_inline_voice_tags",
    "split_tts_sentences_preserving_tags",
    "strip_inline_voice_tags",
]
