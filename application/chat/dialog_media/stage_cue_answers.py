"""Checks on the stage-cue answer: each field is kept only when it is well formed and safe.

The answer may add cues but must never change what the line says, so the voiced text is always
made from the line itself:

* Inline tags: the answer copies the line out with tags put in. Only where the tags stand is
  taken from it, and only when the rest of the copy is the line character for character (digits,
  signs, units, punctuation, spacing and case all count; only the spacing right beside a tag may
  differ). The tags are then put into the line's own text.
* Tone spans: the answer's spans are matched on the line's words (ignoring spacing, punctuation
  and case) only to find where they meet; the spans voiced are cut from the line's own text.
"""

from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from ai.tts.voice_tags import INLINE_VOICE_TAG_RE, keep_known_inline_voice_tags

MAX_VOICE_INSTRUCT_CHARS = 80
MAX_TONE_SEGMENTS = 6

TagGroups = tuple[tuple[str, tuple[str, ...]], ...]

# One or more ``[...]`` in a row with the spacing around and between them.
_TAG_RUN_RE = re.compile(rf"(?:\s*{INLINE_VOICE_TAG_RE.pattern})+\s*")
# Marks that belong to the number they touch: sign, decimal and group marks, percent, units, money.
_NUMBER_MARKS = frozenset("+-−.,:/%‰‱°$€£¥")


def parse_stage_cues_json(raw: str) -> dict[str, Any] | None:
    """Read the answer's JSON object, tolerating code fences and stray text around it."""
    text = str(raw or "").strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        payload = json.loads(text[start : end + 1])
    except (TypeError, ValueError):
        return None
    return payload if isinstance(payload, dict) else None


def _spoken_signature(text: str) -> str:
    """The words of ``text`` alone: no tags, spacing, punctuation, symbols or case."""
    bare = INLINE_VOICE_TAG_RE.sub("", str(text or ""))
    return "".join(
        ch for ch in bare.casefold() if not unicodedata.category(ch).startswith(("P", "Z", "S", "C"))
    )


def _inside_a_word(text: str, at: int) -> bool:
    """Whether a tag at ``at`` (with no space there) would cut a number or a Latin word in two."""
    if not 0 < at < len(text):
        return False
    before, after = text[at - 1], text[at]

    def word(ch: str) -> bool:
        return ch.isdigit() or (ch.isascii() and ch.isalpha())

    if word(before) and word(after):
        return True
    return (before.isdigit() and after in _NUMBER_MARKS) or (before in _NUMBER_MARKS and after.isdigit())


def accept_voice_text(candidate: Any, speech: str, tag_groups: TagGroups) -> str | None:
    """``speech`` with the known tags of ``candidate`` put where the answer put them.

    ``candidate`` is the director's copy of ``speech`` with tags in it. With every ``[...]`` and
    the spacing beside it taken out, it must be ``speech`` exactly, or ``None`` is returned and
    the line is voiced as written. The text returned is built from ``speech``: its own characters
    and spacing, the known tags (written the engine's way) in between, unknown tags dropped. A
    tag inside a number (``12[sighs].5``) or a Latin word rejects the answer too, and a line that
    holds ``[...]`` of its own takes no tags (they could not be told apart).
    """
    if not isinstance(candidate, str) or not candidate.strip() or INLINE_VOICE_TAG_RE.search(speech):
        return None
    known = [tag for _kind, tags in tag_groups for tag in tags]
    copy = candidate.strip()
    out: list[str] = []
    at = 0  # how much of ``speech`` the copy has matched so far
    start = 0
    for run in _TAG_RUN_RE.finditer(copy):
        words = copy[start : run.start()]
        if not speech.startswith(words, at):
            return None
        begin, words_end = at, at + len(words)
        at = len(speech) - len(speech[words_end:].lstrip())
        out.append(speech[begin:at])  # the words, then the line's own spacing here (if any)
        tags = keep_known_inline_voice_tags(run.group(), known)
        if tags and at == words_end and _inside_a_word(speech, at):
            return None
        if tags:
            # The answer's spacing beside a tag is added only where the line has none of its own.
            space_before = run.group()[0].isspace() and at == words_end and at > 0
            space_after = run.group()[-1].isspace() and run.end() < len(copy)
            out.append(f"{' ' if space_before else ''}{tags}{' ' if space_after else ''}")
        start = run.end()
    if copy[start:] != speech[at:]:
        return None
    out.append(speech[at:])
    return "".join(out)


def _spoken_width(ch: str) -> int:
    return 0 if unicodedata.category(ch).startswith(("P", "Z", "S", "C")) else len(ch.casefold())


def align_tone_segments(candidate: Any, speech: str) -> list[tuple[str, str]] | None:
    """``(tone, text)`` spans cut from ``speech`` itself where the answer's spans meet.

    The answer's spans must voice exactly the words of ``speech``; the cuts keep the line's own
    punctuation and spacing. ``None`` when the answer is malformed or changed the words.
    """
    if not isinstance(candidate, list) or not candidate or len(candidate) > MAX_TONE_SEGMENTS:
        return None
    if INLINE_VOICE_TAG_RE.search(speech):
        return None
    spans: list[tuple[str, int]] = []
    for item in candidate:
        if not isinstance(item, dict):
            return None
        text, tone = item.get("text"), item.get("tone", "")
        if not isinstance(text, str) or not isinstance(tone, str):
            return None
        width = len(_spoken_signature(text))
        if width:
            spans.append((tone.strip(), width))
    if not spans or sum(width for _tone, width in spans) != len(_spoken_signature(speech)):
        return None
    if "".join(_spoken_signature(item.get("text", "")) for item in candidate) != _spoken_signature(speech):
        return None
    out: list[tuple[str, str]] = []
    start = 0
    seen = 0
    goal = spans[0][1]
    index = 0
    for pos, ch in enumerate(speech):
        width = _spoken_width(ch)
        if width and seen == goal and index < len(spans) - 1:
            out.append((spans[index][0], speech[start:pos]))
            start, index = pos, index + 1
            goal += spans[index][1]
        seen += width
    out.append((spans[index][0], speech[start:]))
    return out if len(out) == len(spans) else None


def sprite_key(value: Any) -> str:
    """A sprite id compared the way the sprite lookup compares it (``"03"`` is ``"3"``)."""
    if isinstance(value, bool) or value is None:
        return ""
    text = str(value).strip()
    try:
        return str(int(text))
    except ValueError:
        return text


def accept_sprite(candidate: Any, choices: tuple[tuple[str, str], ...]) -> str | None:
    """The offered sprite id the answer picked; ``None`` when it picked one that was not offered."""
    key = sprite_key(candidate)
    for sprite, _label in choices:
        if key and sprite_key(sprite) == key:
            return sprite
    return None


def accept_voice_instruct(candidate: Any) -> str:
    """Return a short one-line voice direction, or ``""``."""
    if not isinstance(candidate, str):
        return ""
    clean = re.sub(r"\s+", " ", candidate).strip()
    return clean if 0 < len(clean) <= MAX_VOICE_INSTRUCT_CHARS else ""


__all__ = [
    "MAX_TONE_SEGMENTS",
    "MAX_VOICE_INSTRUCT_CHARS",
    "TagGroups",
    "accept_sprite",
    "accept_voice_instruct",
    "accept_voice_text",
    "align_tone_segments",
    "parse_stage_cues_json",
    "sprite_key",
]
