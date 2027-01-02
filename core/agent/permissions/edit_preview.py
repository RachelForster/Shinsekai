"""Predict the file content Pi 1.0.4's native ``edit`` and ``write`` tools produce.

The host records the expected digest before such a write runs. When the
executor dies before the result is recorded, comparing the file with the prior
and expected digests tells whether the write landed. The rules mirror the
pinned Pi runtime (``core/tools/edit-diff`` and ``write``): UTF-8 text, BOM
kept, line endings detected from the first line break, every ``oldText``
matched exactly and uniquely, edits applied together on the original text.
Anything that would use Pi's fuzzy matching is reported as unpredictable.
"""

from __future__ import annotations

import hashlib
import unicodedata

_QUOTES = str.maketrans(
    {
        **{code: "'" for code in (0x2018, 0x2019, 0x201A, 0x201B)},
        **{code: '"' for code in (0x201C, 0x201D, 0x201E, 0x201F)},
        **{code: "-" for code in (*range(0x2010, 0x2016), 0x2212)},
        **{code: " " for code in (0x00A0, *range(0x2002, 0x200B), 0x202F, 0x205F, 0x3000)},
    }
)


def _to_lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _fuzzy(text: str) -> str:
    lines = unicodedata.normalize("NFKC", text).split("\n")
    return "\n".join(line.rstrip() for line in lines).translate(_QUOTES)


def _line_ending(text: str) -> str:
    crlf, lf = text.find("\r\n"), text.find("\n")
    if lf == -1 or crlf == -1:
        return "\n"
    return "\r\n" if crlf < lf else "\n"


def _digest(text: str) -> str | None:
    try:
        return hashlib.sha256(text.encode("utf-8")).hexdigest()
    except UnicodeEncodeError:
        return None


def expected_after_write(content: object) -> str | None:
    """SHA-256 of the file after ``write`` stores ``content``."""
    return _digest(content) if isinstance(content, str) else None


def expected_after_edit(current: bytes | None, edits: object) -> str | None:
    """SHA-256 of the file after ``edit`` applies ``edits``; ``None`` if unknown."""
    if current is None or not isinstance(edits, list) or not edits:
        return None
    try:
        text = current.decode("utf-8")
    except UnicodeDecodeError:
        return None  # Pi would substitute replacement characters.
    bom = "﻿" if text.startswith("﻿") else ""
    text = text[len(bom):]
    ending = _line_ending(text)
    base = _to_lf(text)
    fuzzy_base = _fuzzy(base)
    matches = []
    for edit in edits:
        if not isinstance(edit, dict):
            return None
        old, new = edit.get("oldText"), edit.get("newText")
        if not isinstance(old, str) or not isinstance(new, str):
            return None
        old, new = _to_lf(old), _to_lf(new)
        index = base.find(old) if old else -1
        fuzzy_old = _fuzzy(old)
        if index < 0 or not fuzzy_old or fuzzy_base.count(fuzzy_old) != 1:
            return None
        matches.append((index, len(old), new))
    matches.sort()
    for previous, current_match in zip(matches, matches[1:]):
        if previous[0] + previous[1] > current_match[0]:
            return None
    result = base
    for index, length, new in reversed(matches):
        result = result[:index] + new + result[index + length:]
    if result == base:
        return None
    if ending == "\r\n":
        result = result.replace("\n", "\r\n")
    return _digest(bom + result)


__all__ = ["expected_after_edit", "expected_after_write"]
