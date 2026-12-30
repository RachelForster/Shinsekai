"""Render and validate numbered choices on user input cards."""

from __future__ import annotations

import re

_LIST_SEPARATOR = re.compile(r"[,;\n\u3001\uff0c]+")


def numbered(text: str, labels: list[str]) -> str:
    """A question whose choices the user answers by typing their numbers or names."""
    return "\n".join([text, *(f"{index}. {label}" for index, label in enumerate(labels, 1))])


def picked(reply: object, labels: list[str]) -> list[int] | None:
    """The choices a typed reply names, by number or by name; ``None`` when one does not fit."""
    names: dict[str, int] = {}
    for index, label in enumerate(labels):
        name = label.strip().casefold()
        names[name] = -1 if name in names else index
    indices = []
    for part in _LIST_SEPARATOR.split(str(reply or "")):
        word = part.strip().rstrip(".")
        index = int(word) - 1 if word.isdecimal() and len(word) <= 9 else names.get(word.casefold(), -1)
        if not 0 <= index < len(labels):
            return None
        if index not in indices:
            indices.append(index)
    return indices or None
