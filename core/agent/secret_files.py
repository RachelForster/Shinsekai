"""Files that hold keys, passwords or sign-ins: a model never reads them.

What a tool reads is sent to the model provider and kept in the chat history,
so one look at a settings file full of keys gives those keys away. The check
goes by name, for the files programs keep secrets in by convention and this
app's own; it cannot know about a key pasted into an ordinary file.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterable
from fnmatch import fnmatchcase

from core.agent.command_words import UNKNOWN, command_words, local_spelling, wildcard_files
from core.agent.permissions.file_identity import canonical_path

_NAMES = (
    # This app's own settings and pairing files, with the copies made beside them.
    "api.yaml*",
    "mcp.yaml*",
    "paired_devices.yaml*",
    "live_token.txt",
    # Development and service credentials.
    ".env",
    ".env.*",
    "*.env",
    ".netrc",
    "_netrc",
    ".npmrc",
    ".pypirc",
    ".pgpass",
    ".git-credentials",
    ".credentials*",
    "credentials",
    "credentials.json",
    "credentials.y*ml",
    "credentials.toml",
    "secrets.json",
    "secrets.y*ml",
    "secrets.toml",
    "client_secret*.json",
    "auth.json",
    # Private keys and signing stores.
    "keystore.properties",
    "*.keystore",
    "*.jks",
    "*.p12",
    "*.pfx",
    "*.pem",
    "*.key",
    "*.ppk",
    "*.kdbx",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    # Browser sign-ins.
    "login data*",
    "cookies",
    "cookies.sqlite*",
    "key4.db",
    "logins.json",
)
_FOLDERS = (".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker")
_TEMPLATES = (".example", ".sample", ".template", ".dist")

# Names the ending of a search filter is tried on.
_SAMPLES = tuple(name.replace("*", filled) for name in _NAMES for filled in ("", "a"))


def _any_case(name: str) -> str:
    return "".join(f"[{char}{char.upper()}]" if char.isalpha() else char for char in name)


SEARCH_EXCLUSION = "!{" + ",".join(map(_any_case, (*_NAMES, *_FOLDERS))) + "}"
"""ripgrep ``--glob`` value that leaves these files out of a folder search."""

REFUSED = (
    "This file holds keys or sign-ins and is never read by a model; tell the user "
    "where it is instead"
)


def _clean(name: str) -> str:
    # Windows opens "x.", "x " and the stream "x::$DATA" as the file "x".
    return name.split(":", 1)[0].rstrip(" .").casefold()


def is_secret_name(name: str) -> bool:
    cleaned = _clean(name)
    if cleaned.endswith(_TEMPLATES):
        return False
    return any(fnmatchcase(cleaned, pattern) for pattern in _NAMES)


def is_secret_path(path: str) -> bool:
    """Whether ``path`` is such a file, or anything inside a folder kept for them."""
    parts = [part for part in re.split(r"[\\/]+", path) if part]
    return bool(parts) and (
        is_secret_name(parts[-1]) or any(_clean(part) in _FOLDERS for part in parts)
    )


def filter_may_match_secrets(pattern: object) -> bool:
    """Whether a file filter such as ``*.yaml`` could let one of these files through.

    Only plain endings (``*.py``, ``*.{ts,tsx}``) and whole names that miss every
    name above count as no.
    """
    if not isinstance(pattern, str) or not pattern or pattern.startswith("!"):
        return True
    last = re.split(r"[\\/]+", pattern)[-1].casefold()
    braces = re.fullmatch(r"([^{}]*)\{([^{}]*)\}([^{}]*)", last)
    choices = (
        [braces[1] + choice + braces[3] for choice in braces[2].split(",")] if braces else [last]
    )
    return any(
        any(fnmatchcase(sample, choice) for sample in _SAMPLES)
        if re.fullmatch(r"\*+(\.[\w-]+)+", choice)
        else is_secret_name(choice) or not re.fullmatch(r"[\w. -]+", choice)
        for choice in choices
    )


def names_secret_file(text: str, bases: Iterable[str | None], shell: str = "bash") -> bool:
    """Whether a command line names a secret file that exists, or a folder kept for them.

    Variables, wildcards and quotes are read as ``shell`` would. A relative name is
    looked up below ``bases`` and below every folder the command itself names
    (``cd folder && cat file``). A name like ``$X/.env`` counts even when nobody can
    tell what ``$X`` is.
    """
    folders = [base for base in bases if base]
    words, wildcards = command_words(text, shell, folders[0] if folders else None)
    for word in words | wildcards:
        if UNKNOWN in word and is_secret_path(word) and not re.search(r"\s", _last_part(word)):
            return True
    named = {word.split(UNKNOWN, 1)[0] for word in words}
    folders += [
        folder
        for base in tuple(folders)
        for word in named
        if (folder := canonical_path(local_spelling(word), base)) and os.path.isdir(folder)
    ]
    for word in filter(is_secret_path, words):
        for base in folders or [None]:
            target = canonical_path(local_spelling(word), base)
            # A folder such as ``~/.ssh`` is read whole by ``grep -r`` or ``tar``.
            if target and (os.path.isfile(target) or _is_key_folder(target)):
                return True
    return any(
        _wildcard_names_secret(word, base, shell) for word in wildcards for base in folders
    )


def _is_key_folder(path: str) -> bool:
    parts = [part for part in re.split(r"[\\/]+", path) if part]
    return os.path.isdir(path) and any(_clean(part) in _FOLDERS for part in parts)


def _last_part(path: str) -> str:
    return re.split(r"[\\/]+", path)[-1]


def _wildcard_names_secret(word: str, base: str, shell: str) -> bool:
    files = wildcard_files(word, base, hidden=shell != "bash")
    if files is None:
        return filter_may_match_secrets(word)
    # In bash a wildcard reaches a folder such as ``.ssh`` only when it spells the dot; in
    # PowerShell a plain ``*`` does, and listing a home folder is no reason to refuse.
    return any(
        is_secret_path(path)
        and (os.path.isfile(path) or (shell == "bash" and _is_key_folder(path)))
        for path in files
    )


__all__ = [
    "REFUSED",
    "SEARCH_EXCLUSION",
    "filter_may_match_secrets",
    "is_secret_name",
    "is_secret_path",
    "local_spelling",
    "names_secret_file",
]
