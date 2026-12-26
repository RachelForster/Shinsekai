"""Which shell commands only read, and which are routine enough to run without a check.

A command qualifies only if every part of it is understood: plain words joined
by ``&&``, ``||``, ``;``, ``|`` or line breaks, each part a listed program with
listed options. Looking at files and at a repository, staging and new folders
are listed. Staging means files named one by one: everything at once
(``git add .``, ``-A``, a folder) can take a file with keys along, and what is
staged can then be printed, so that and reading the staged changes ask. So does
comparing whole folders, which prints files git does not follow.
Everything else asks as before: deleting, moving, overwriting,
installing, sending, starting other programs, and any spelling this module does
not read with certainty (variables, substitutions, wildcards, redirects into
files). So does whatever runs a project's own code: its scripts, tests and
builds, and a commit, which runs its hooks. Their names say nothing about what
they do, so ``project_scripts`` reads that up for whoever decides.

``git`` uses a repository's settings and qualifies only inside the folders the
user authorized.

``is_reading_command`` is the stricter half: no staging and no new folders.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from core.agent.permissions.file_identity import canonical_path
from core.agent.permissions.permission_policy import PermissionScope
from core.agent.secret_files import is_secret_path, local_spelling

_OPERATORS = ("&&", "||", ";", "|", "\n")
_QUIET = {
    "bash": re.compile(r"(?:[12]?>\s?/dev/null|2>&1)(?=[\s;|]|$)"),
    "powershell": re.compile(r"(?:[12]?>\s?\$null|2>&1)(?=[\s;|]|$)"),
}
# Outside quotes these expand, group, redirect or start something.
_ACTIVE = set("$`<>(){}*?[]!,")
_WORD_START = set("~@#&")
# PowerShell reads typographic quotes and dashes like the plain ones; control
# characters and unusual spaces separate words for one shell and not the other.
_LOOKALIKES = re.compile(
    "[\x00-\x08\x0b-\x1f\x7f\x85\xa0\u1680\u2000-\u201f\u2028-\u202f\u205f\u3000\ufeff]"
)

_READERS = {
    "bash": {
        "cat": r"-[AbEenstTuv]+",
        "head": r"-\d+|-[nc]\d*|-q|--(lines|bytes)=\d+",
        "tail": r"-\d+|-[nc]\d*|-q|--(lines|bytes)=\d+",
        "wc": r"-[clmwL]+",
        "ls": r"-[A-Za-z1]+",
        "stat": r"-c|-L",
        "cut": r"-[dfcbs].*",
        "tr": r"-[dcs]+",
        "diff": r"-[uqwbB]+",
        "grep": r"-[ivnocwxEFhHlLsm]+\d*|-[ABC]\d*|--color=never",
        "pwd": r"-[LP]",
        "which": r"-a",
        "true": r"(?!)",
    },
    "powershell": {
        "get-content": r"-(path|literalpath|totalcount|tail|head|first|raw|encoding)",
        "get-childitem": r"-(path|literalpath|recurse|file|directory|force|name|filter|depth)",
        "get-item": r"-(path|literalpath|force)",
        "test-path": r"-(path|literalpath|pathtype)",
        "resolve-path": r"-(path|literalpath)",
        "get-filehash": r"-(path|literalpath|algorithm)",
        "measure-object": r"-(line|word|character|sum|property)",
        "select-object": r"-(first|last|skip|unique|property|expandproperty)",
        "get-location": r"(?!)",
        "get-date": r"-format",
    },
}
_ALIASES = {
    "gc": "get-content",
    "cat": "get-content",
    "type": "get-content",
    "ls": "get-childitem",
    "dir": "get-childitem",
    "gci": "get-childitem",
    "gi": "get-item",
    "measure": "measure-object",
    "select": "select-object",
    "echo": "write-output",
    "pwd": "get-location",
    "sl": "cd",
    "chdir": "cd",
    "set-location": "cd",
}

_GIT_LOOK = {"status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe", "shortlog"}
_GIT_LISTS = {
    "branch": r"-[arv]+|--(all|remotes|list|show-current)",
    "stash": r"list",
    "worktree": r"list",
}
_GIT_ADD = re.compile(r"-N|--intent-to-add")
# Git reads a path to stage as a pattern: these match other names, or change what the rest
# means. On Windows it takes a backslash for a separator, elsewhere for an escape.
_GIT_PATTERN = re.compile(r"^:|[*?\[]" if os.name == "nt" else r"^:|[*?\[\\]")
# Git accepts any unambiguous beginning of an option's name.
_GIT_ACTS = ("--output", "--ext-diff", "--textconv")
# These print what is staged, or what git does not follow, whichever files that is.
_GIT_UNNAMED = ("--cached", "--staged", "--verbose", "--no-index")

_VERSION = re.compile(r"--version|-V|-v")
_RUNNERS = ("npm", "pnpm", "yarn")
_PROGRAMS = {
    *("git", "node", "python", "py", "pytest", "mypy", "ruff", "tsc", "vitest", "prettier"),
    *_RUNNERS,
}
"""What may be asked for its version."""


def _split(shell: str, command: str) -> list[list[str]] | None:
    """The command's parts as word lists, or ``None`` if it is not plain enough."""
    text = command.replace("\r\n", "\n").strip()
    if _LOOKALIKES.search(text):
        return None
    parts: list[list[str]] = [[]]
    word: str | None = None
    quote = ""
    index = 0
    while index < len(text):
        char = text[index]
        if char in "$`":
            return None
        if quote:
            if char == quote:
                quote = ""
            elif char == "\\" and shell == "bash" and quote == '"':
                return None
            else:
                word = (word or "") + char
            index += 1
            continue
        if word is None and (quiet := _QUIET[shell].match(text, index)):
            index = quiet.end()
            continue
        operator = next((item for item in _OPERATORS if text.startswith(item, index)), "")
        if operator or char.isspace():
            if word is not None:
                parts[-1].append(word)
                word = None
            if operator and (parts[-1] or operator != "\n"):
                if not parts[-1]:
                    return None
                parts.append([])
            index += len(operator) or 1
            continue
        if char in _ACTIVE or char == "&" or (char == "\\" and shell == "bash"):
            return None
        if word is None and char in _WORD_START:
            return None
        if char in "'\"":
            quote, word = char, word or ""
        else:
            word = (word or "") + char
        index += 1
    if quote:
        return None
    if word is not None:
        parts[-1].append(word)
    if not parts[-1]:
        parts.pop()
    return parts if parts and all(parts) else None


def _harmless_word(word: str) -> bool:
    """Not a secret file, another machine, process data or a drive like ``env:``."""
    return not (
        is_secret_path(word)
        or word.startswith(("//", "\\\\", "/dev", "/sys"))
        or "proc" in re.split(r"[\\/]+", word)
        or re.match(r"[A-Za-z]\w+:", word)
        or "::" in word
    )


class _Line:
    """One command line, read part by part from the folder it starts in."""

    def __init__(
        self, shell: str, scope: PermissionScope, folder: str | None, *, reads_only: bool
    ) -> None:
        self.shell, self.scope, self.folder = shell, scope, folder
        self.reads_only = reads_only

    def _inside(self, word: str) -> str | None:
        """The path ``word`` names, if it lies in an authorized folder."""
        path = canonical_path(local_spelling(word), self.folder)
        return path if path and self.scope.contains(path) else None

    def routine(self, words: list[str]) -> bool:
        name, rest = words[0], words[1:]
        if self.shell == "powershell":
            name = name.casefold()
            name = _ALIASES.get(name, name)
        name = name.removesuffix(".exe")
        if name == "cd":
            return self._enter(rest)
        if name in ("echo", "write-output"):
            return True  # Only literal text gets here.
        if name == "get-content" and any(set("*?[") & set(word) for word in rest):
            return False  # PowerShell fills in wildcards even inside quotes.
        allowed = _READERS[self.shell].get(name)
        if allowed is not None:
            flags = re.IGNORECASE if self.shell == "powershell" else 0
            return all(
                re.fullmatch(allowed, word, flags) if word.startswith("-") else _harmless_word(word)
                for word in rest
            )
        if len(rest) == 1 and _VERSION.fullmatch(rest[0]):
            return name in _PROGRAMS
        if name == "mkdir":
            return not self.reads_only and self._all_inside([word for word in rest if word != "-p"])
        if self.folder is None or not self.scope.contains(self.folder):
            return False  # Git uses this folder's own settings.
        return name == "git" and self._git(rest)

    def _enter(self, rest: list[str]) -> bool:
        target = self._inside(rest[0]) if len(rest) == 1 else None
        if target is None or not os.path.isdir(target) or is_secret_path(target):
            return False
        self.folder = target
        return True

    def _all_inside(self, words: list[str]) -> bool:
        return bool(words) and all(
            not word.startswith("-") and self._inside(word) for word in words
        )

    @staticmethod
    def _is_folder(word: str, folder: str | None) -> bool:
        path = canonical_path(local_spelling(word), folder)
        return bool(path) and os.path.isdir(path)

    def _staged_alone(self, word: str, folder: str | None) -> bool:
        """Whether ``word`` is one existing file, in an authorized folder, that holds no keys."""
        path = canonical_path(local_spelling(word), folder)
        return bool(
            path
            and not _GIT_PATTERN.search(word)
            and self.scope.contains(path)
            and os.path.isfile(path)
            and not is_secret_path(word)
            and not is_secret_path(path)
        )

    def _git(self, rest: list[str]) -> bool:
        folder = self.folder
        if rest[:1] == ["-C"] and len(rest) > 2:
            folder = self._inside(rest[1])
            if folder is None:
                return False
            rest = rest[2:]
        if not rest:
            return False
        action, words = rest[0], rest[1:]
        if action in _GIT_LISTS:
            return (bool(words) or action == "branch") and all(
                re.fullmatch(_GIT_LISTS[action], word) for word in words
            )
        if action == "add":
            end = words.index("--") if "--" in words else len(words)
            options = [word for word in words[:end] if word.startswith("-")]
            files = [word for word in words[:end] if not word.startswith("-")] + words[end + 1 :]
            return (
                not self.reads_only
                and bool(files)
                and all(_GIT_ADD.fullmatch(word) for word in options)
                and all(self._staged_alone(word, folder) for word in files)
            )
        if action == "diff" and sum(self._is_folder(word, folder) for word in words) > 1:
            return False  # Outside a repository git compares the two, files with keys and all.
        return action in _GIT_LOOK and all(
            not any(
                len(option) > 2 and (full.startswith(option) or option.startswith(full))
                for full in (*_GIT_ACTS, *_GIT_UNNAMED)
                for option in [word.split("=", 1)[0]]
            )
            and not re.fullmatch(r"-[A-Za-z]*v[A-Za-z]*", word)
            and not any(is_secret_path(part) for part in word.split(":"))
            for word in words
        )


def _understood(
    shell: str, command: str, scope: PermissionScope, folder: str | None, *, reads_only: bool
) -> bool:
    parts = _split(shell, command) if shell in _READERS else None
    if parts is None:
        return False
    line = _Line(shell, scope, folder, reads_only=reads_only)
    return all(line.routine(words) for words in parts)


def is_routine_command(
    shell: str, command: str, *, scope: PermissionScope, folder: str | None
) -> bool:
    """Whether ``command`` is fully understood and only does listed, routine things.

    ``folder`` is where the shell starts; ``scope`` the folders it may work in.
    """
    return _understood(shell, command, scope, folder, reads_only=False)


def is_reading_command(
    shell: str, command: str, *, scope: PermissionScope, folder: str | None
) -> bool:
    """Whether ``command`` is fully understood and changes nothing."""
    return _understood(shell, command, scope, folder, reads_only=True)


def project_scripts(command: str, folder: str | None) -> str:
    """What the ``package.json`` scripts that ``command`` starts really run, one per line."""
    words = [word for word in re.split(r"[\s'\"`=;|&<>(),]+", command) if word]
    if folder is None or not set(_RUNNERS) & set(words):
        return ""
    folders = [folder]
    for word in words:
        path = canonical_path(local_spelling(word), folder)
        if path and os.path.isdir(path):
            folders.append(path)
    lines: list[str] = []
    for place in dict.fromkeys(folders):
        try:
            package = json.loads((Path(place) / "package.json").read_text(encoding="utf-8"))
            scripts = package["scripts"]
            lines += [
                f"{name}: {scripts[name]}"
                for word in dict.fromkeys(words)
                for name in (f"pre{word}", word, f"post{word}")
                if name in scripts
            ]
        except (OSError, ValueError, KeyError, TypeError):
            continue  # No package here, or none that can be read.
    return "\n".join(lines)


__all__ = ["is_reading_command", "is_routine_command", "project_scripts"]
