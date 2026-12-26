"""What the words of a shell command stand for, as far as that can be told without running it.

Quotes and escapes are taken off, variables filled in and braces written out; wildcards are
matched against the disk. What only the shell can know, such as another command's output or a
variable set elsewhere, stays in the word as ``UNKNOWN``.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterator, Mapping
from fnmatch import fnmatchcase
from pathlib import Path

from core.agent.permissions.file_identity import canonical_path

UNKNOWN = "\ue000"
"""Stands for text that is not known before the command runs."""

# A wildcard or brace inside quotes is plain text: kept under a stand-in until the others are read.
_QUOTED = {char: chr(0xE001 + index) for index, char in enumerate("*?[{},")}
_PLAIN = str.maketrans({stand_in: char for char, stand_in in _QUOTED.items()})

_SEPARATORS = r"[\s'\"`=;|&<>(),]+"
_OUTPUT = re.compile(r"\$\([^()]*\)")
_BACKTICKS = re.compile(r"`[^`]*`")
_VARIABLE = re.compile(
    r"\$\{(?:env:)?(\w+)\}|\$(?:env:)?(\w+)|%(\w+)%|\$\{[^}]*\}|\$[@*#?!$-]", re.IGNORECASE
)
_ASSIGNMENT = re.compile(
    r"(?<![\w-])\$?(?:env:)?([A-Za-z_]\w*)\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s;|&<>()]+)", re.IGNORECASE
)
_BRACES = re.compile(r"\{([^{}]*,[^{}]*)\}")
_WILDCARD = re.compile(r"[*?\[]")
# Reads the text it is given as a command of its own, so quotes around a wildcard no longer hold.
_ANOTHER_SHELL = re.compile(
    r"(?<![\w.-])(?:(?:ba|da|k|z)?sh|eval|pwsh|powershell|cmd)(?:\.exe)?(?=\s)", re.IGNORECASE
)

_MAX_WORDS = 400
_MAX_CHOICES = 64
_MAX_ENTRIES = 20_000


def local_spelling(word: str) -> str:
    """``/d/work`` as Git Bash writes it, in the form Windows opens (``D:/work``)."""
    if os.name == "nt" and (match := re.match(r"/([A-Za-z])(/|$)", word)):
        return f"{match[1].upper()}:/{word[3:]}"
    return word


class _Variables:
    def __init__(self, text: str, folder: str | None, environ: Mapping[str, str]) -> None:
        self._environ = environ
        home = environ.get("HOME") or str(Path.home())
        self._known = {"HOME": home, **({"PWD": folder} if folder else {})}
        for name, value in _ASSIGNMENT.findall(text):
            self._known[name.upper()] = self.fill(value.strip("'\""))

    def fill(self, word: str) -> str:
        def value(match: re.Match) -> str:
            name = match[1] or match[2] or match[3]
            if not name:
                return UNKNOWN
            found = self._known.get(name.upper()) or self._environ.get(name)
            return found or (match[0] if match[3] else UNKNOWN)

        return _VARIABLE.sub(value, word)


def _tokens(text: str, shell: str) -> Iterator[str]:
    """The words as the shell reads them, without quotes and escapes."""
    escape = "\\" if shell == "bash" else "`"
    word, quote, index = "", "", 0
    while index < len(text):
        char = text[index]
        if char == escape and quote != "'" and index + 1 < len(text):
            index += 1
            word += _QUOTED.get(text[index], text[index])
        elif quote:
            if char == quote:
                quote = ""
            else:
                # PowerShell's own commands fill in wildcards even inside quotes.
                word += _QUOTED.get(char, char) if shell == "bash" else char
        elif char in "'\"":
            quote = char
        elif char.isspace() or char in ";|&<>()" or (char == "," and shell != "bash"):
            if word:
                yield word
            word = ""
        else:
            word += char
        index += 1
    if word:
        yield word


def _choices(word: str) -> list[str]:
    """``a.{b,c}`` as ``a.b`` and ``a.c``."""
    done: list[str] = []
    waiting = [word]
    while waiting and len(done) + len(waiting) < _MAX_CHOICES:
        item = waiting.pop()
        braces = _BRACES.search(item)
        if braces is None:
            done.append(item)
        else:
            head, tail = item[: braces.start()], item[braces.end() :]
            waiting += [head + choice + tail for choice in braces[1].split(",")]
    return done + waiting


def _path_parts(word: str) -> Iterator[str]:
    """The word, and what follows ``=`` or ``@`` in it (``--file=x``, ``-d @x``)."""
    yield word
    for match in re.finditer(r"[=@]", word):
        yield word[match.end() :]


def command_words(
    text: str, shell: str, folder: str | None, environ: Mapping[str, str] | None = None
) -> tuple[set[str], set[str]]:
    """The words ``text`` names, and those of them whose wildcards the shell fills in."""
    variables = _Variables(text, folder, os.environ if environ is None else environ)
    outputs_open = text
    for _ in range(10):
        outputs_open, found = _OUTPUT.subn(UNKNOWN, outputs_open)
        if not found:
            break
    if shell == "bash":
        outputs_open = _BACKTICKS.sub(UNKNOWN, outputs_open)

    # Split at every quote and sign too: a command may hold another command as text.
    plain = {variables.fill(word) for word in re.split(_SEPARATORS, text)[:_MAX_WORDS] if word}
    wildcards = (
        {word for word in plain if _WILDCARD.search(word)} if _ANOTHER_SHELL.search(text) else set()
    )
    for source in {text, outputs_open}:
        for index, token in enumerate(_tokens(source, shell)):
            if index >= _MAX_WORDS:
                break
            filled = variables.fill(token)
            for choice in _choices(filled) if shell == "bash" else [filled]:
                for part in filter(None, _path_parts(choice)):
                    (wildcards if _WILDCARD.search(part) else plain).add(part.translate(_PLAIN))
    return plain, wildcards


def wildcard_files(word: str, folder: str, *, hidden: bool) -> list[str] | None:
    """The files ``word`` stands for below ``folder``; ``None`` if there are too many to look at.

    ``hidden``: ``*`` also stands for names that start with a dot, as in PowerShell.
    """
    parts = re.split(r"[\\/]+", local_spelling(word))
    first = next(index for index, part in enumerate(parts) if _WILDCARD.search(part))
    start = "/".join(parts[:first])
    if parts[0] == "" and first == 1:
        start = "/"
    elif re.fullmatch(r"[A-Za-z]:", start):
        start += "/"
    base = canonical_path(start, folder) if start else folder
    found, seen = [base] if base else [], 0
    for part in parts[first:]:
        if not _WILDCARD.search(part):
            found = [path for item in found if os.path.exists(path := os.path.join(item, part))]
            continue
        pattern, matches = part.casefold(), []
        for item in found:
            try:
                with os.scandir(item) as entries:
                    for entry in entries:
                        seen += 1
                        if seen > _MAX_ENTRIES:
                            return None
                        if entry.name.startswith(".") and not (hidden or pattern.startswith(".")):
                            continue
                        if fnmatchcase(entry.name.casefold(), pattern):
                            matches.append(entry.path)
            except OSError:
                continue  # Not a folder, or not open to this user.
        found = matches
    return found


__all__ = ["UNKNOWN", "command_words", "local_spelling", "wildcard_files"]
