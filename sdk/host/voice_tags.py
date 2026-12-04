"""Pure primitives for character emotion trigger tags and inline ``{tag}`` speech routing."""

from __future__ import annotations

from collections.abc import Set as AbstractSet
import re

VOICE_TRIGGER_TAG_MAX_LENGTH = 48
VOICE_TRIGGER_TAG_RE = re.compile(r"^[a-z][a-z0-9_-]{0,47}$")
INLINE_VOICE_TONE_TAG_RE = re.compile(r"\{([A-Za-z][A-Za-z0-9_-]{0,47})?\}")
RESERVED_VOICE_TRIGGER_TAGS: frozenset[str] = frozenset({"default", "reset", "none"})
DEFAULT_VOICE_TONE_RESET_TAGS: frozenset[str] = (
    frozenset({""}) | RESERVED_VOICE_TRIGGER_TAGS
)

_WHITESPACE_OR_SEP_RE = re.compile(r"[\s./:,;]+")
_DISALLOWED_TAG_CHARS_RE = re.compile(r"[^a-z0-9_-]+")
_MULTI_UNDERSCORE_RE = re.compile(r"_+")


def normalize_voice_trigger_tag(raw: str | None, *, coerce: bool = False) -> str:
    """Normalize a voice reference trigger tag.

    With ``coerce=False`` (default), empty values return ``""`` and non-empty
    values must match ``VOICE_TRIGGER_TAG_RE`` (after stripping optional ``{...}``
    and lowercasing), otherwise ``ValueError`` is raised.

    With ``coerce=True``, arbitrary English/ASCII labels are sanitized into a
    valid lowercase slug (or ``""`` if no usable ASCII alphanumerics remain).
    """
    text = str(raw or "").strip()
    if text.startswith("{") and text.endswith("}"):
        text = text[1:-1].strip()
    text = text.lower()
    if not text:
        return ""

    if not coerce:
        if not VOICE_TRIGGER_TAG_RE.fullmatch(text):
            raise ValueError(
                f"Invalid voice trigger tag {raw!r}: expected lowercase ASCII "
                "letters, digits, '_' or '-' starting with a letter."
            )
        if text in RESERVED_VOICE_TRIGGER_TAGS:
            raise ValueError(
                f"Reserved voice trigger tag {raw!r}: 'default', 'reset', and 'none' "
                "are reserved reset directives."
            )
        return text

    slug = _WHITESPACE_OR_SEP_RE.sub("_", text)
    slug = _DISALLOWED_TAG_CHARS_RE.sub("", slug)
    slug = _MULTI_UNDERSCORE_RE.sub("_", slug).strip("_-")
    if not slug:
        return ""
    if not slug[0].isalpha() or slug in RESERVED_VOICE_TRIGGER_TAGS:
        slug = f"tone_{slug}"
    return slug[:VOICE_TRIGGER_TAG_MAX_LENGTH].rstrip("_-")


def dedupe_voice_trigger_tag(base: str, used: AbstractSet[str]) -> str:
    """Return a unique non-reserved trigger tag not present in ``used``."""
    blocked = set(used) | RESERVED_VOICE_TRIGGER_TAGS
    clean = normalize_voice_trigger_tag(base, coerce=True) or "tone"
    if clean not in blocked:
        return clean
    stem = clean[:42].rstrip("_-") or "tone"
    suffix = 2
    while True:
        candidate = f"{stem}_{suffix}"
        if candidate not in blocked:
            return candidate
        suffix += 1


def split_voice_tone_segments(text: str | None) -> list[tuple[str | None, str]]:
    """Split speech into ordered ``(trigger_tag_or_None, segment_text)`` pairs.

    An inline ``{tag}`` switches the active tone for all following text until
    another ``{tag}`` appears. ``{}``, ``{default}``, ``{reset}``, and
    ``{none}`` reset the active tone back to ``None`` (default reference voice).
    """
    raw = str(text or "")
    if not raw.strip():
        return []

    segments: list[tuple[str | None, str]] = []
    active_tag: str | None = None
    cursor = 0

    def _append_chunk(chunk: str, tag: str | None) -> None:
        cleaned = chunk.strip()
        if not cleaned:
            return
        if segments and segments[-1][0] == tag:
            prev_tag, prev_text = segments[-1]
            segments[-1] = (prev_tag, f"{prev_text} {cleaned}")
        else:
            segments.append((tag, cleaned))

    for match in INLINE_VOICE_TONE_TAG_RE.finditer(raw):
        start, end = match.span()
        if start > cursor:
            _append_chunk(raw[cursor:start], active_tag)
        token = (match.group(1) or "").strip().lower()
        active_tag = None if token in DEFAULT_VOICE_TONE_RESET_TAGS else token
        cursor = end

    if cursor < len(raw):
        _append_chunk(raw[cursor:], active_tag)

    return segments


def extract_leading_voice_tone_tag(text: str | None) -> str | None:
    """Return the effective leading ``{tag}`` at the start of ``text``, if any."""
    rest = str(text or "").lstrip()
    leading_tag: str | None = None
    while rest:
        match = INLINE_VOICE_TONE_TAG_RE.match(rest)
        if match is None:
            break
        token = (match.group(1) or "").strip().lower()
        leading_tag = None if token in DEFAULT_VOICE_TONE_RESET_TAGS else token
        rest = rest[match.end() :].lstrip()
    return leading_tag


def strip_voice_tone_tags(text: str | None) -> str:
    """Remove inline ``{tag}`` markers for UI display while keeping newlines."""
    raw = str(text or "")
    if not raw:
        return ""
    out: list[str] = []
    cursor = 0
    for match in INLINE_VOICE_TONE_TAG_RE.finditer(raw):
        start, end = match.span()
        if start > cursor:
            out.append(raw[cursor:start])
        prev_char = raw[start - 1] if start > 0 else ""
        # Consume spaces after the tag only when it sits after start/newline/CJK punctuation
        # so ``Hello {tag} world`` keeps one separating space while ``。{tag} 太好了`` joins cleanly.
        if (
            not prev_char
            or prev_char in "\r\n。！？，、；：「『（【"
        ):
            while end < len(raw) and raw[end] in " \t":
                end += 1
        cursor = end
    if cursor < len(raw):
        out.append(raw[cursor:])
    cleaned = "".join(out)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"[ \t]*\n[ \t]*", "\n", cleaned)
    return cleaned.strip()


__all__ = [
    "DEFAULT_VOICE_TONE_RESET_TAGS",
    "INLINE_VOICE_TONE_TAG_RE",
    "RESERVED_VOICE_TRIGGER_TAGS",
    "VOICE_TRIGGER_TAG_MAX_LENGTH",
    "VOICE_TRIGGER_TAG_RE",
    "dedupe_voice_trigger_tag",
    "extract_leading_voice_tone_tag",
    "normalize_voice_trigger_tag",
    "split_voice_tone_segments",
    "strip_voice_tone_tags",
]
