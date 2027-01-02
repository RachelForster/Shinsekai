"""Pick the wardrobe notes out of a character setting for compact briefs.

Compact prompt mode shows supporting characters only their brief, but the
outfit switching rule relies on wardrobe notes kept in the full setting. This
module keeps the wardrobe part of the setting without the rest of it.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

# Matched case-insensitively in any language: a setting can be written in a
# language other than the UI locale.
WARDROBE_KEYWORDS: tuple[str, ...] = (
    # zh_CN
    "衣柜",
    "服装",
    "换装",
    "穿着",
    "着装",
    "衣服",
    # en
    "wardrobe",
    "outfit",
    "clothing",
    "clothes",
    "attire",
    "dress code",
    # ja
    "衣装",
    "着替え",
    "ワードローブ",
)

_HEADING = re.compile(r"^(#+\s*\S.*|【[^】]+】|\[[^\]]+\]|[^:：]{1,30}[:：])$")
_LIST_ITEM = re.compile(r"^([-*•・]|\d+[.)、])\s*")
_LABELLED = re.compile(r"^[^\s:：。．.!?！？,，、]{1,20}\s*[:：]\s*\S")


def _split_sections(setting: str) -> list[list[str]]:
    """Split ``setting`` into paragraphs and labelled sections.

    A blank line ends a section. A heading line (``#``, ``【…】``, ``[…]`` or a
    line ending with a colon) starts a section that runs to the next blank line
    or heading. Outside such a section, each ``label: text`` line starts its own
    section, so a flat key/value setting splits into one item per key.
    """
    sections: list[list[str]] = []
    current: list[str] = []
    under_heading = False

    def close() -> None:
        nonlocal current, under_heading
        if current:
            sections.append(current)
        current, under_heading = [], False

    for raw in setting.splitlines():
        line = raw.strip()
        if not line:
            close()
        elif _HEADING.match(line):
            close()
            current, under_heading = [line], True
        elif (
            not under_heading
            and not _LIST_ITEM.match(line)
            and _LABELLED.match(line)
        ):
            close()
            current = [line]
        else:
            current.append(line)
    close()
    return sections


def extract_wardrobe_notes(
    setting: str,
    groups: Sequence[str],
    brief: str = "",
) -> str:
    """Return the wardrobe notes of ``setting``, or ``""`` when none are found.

    Keeps whole sections that mention a wardrobe keyword, plus single lines that
    name one of the outfit ``groups``; original order, no duplicates, and no
    lines already contained in ``brief``.
    """
    keywords = tuple(keyword.casefold() for keyword in WARDROBE_KEYWORDS)
    folded_groups = tuple(
        group.casefold() for group in (str(g).strip() for g in groups) if group
    )
    kept: list[str] = []
    seen: set[str] = set()
    for section in _split_sections(setting):
        section_hit = any(k in "\n".join(section).casefold() for k in keywords)
        for line in section:
            folded = line.casefold()
            if not (section_hit or any(g in folded for g in folded_groups)):
                continue
            if line in seen or line in brief:
                continue
            seen.add(line)
            kept.append(line)
    return "\n".join(kept)


__all__ = ["WARDROBE_KEYWORDS", "extract_wardrobe_notes"]
