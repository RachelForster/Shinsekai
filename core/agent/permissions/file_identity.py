"""Real file identity, content versions and link checks for file permissions.

Paths given by a model are resolved here once, to an absolute real path that
follows symbolic links and junctions and collapses ``..``. The host then hands
that exact path to the tool, so the checked path and the used path are the same.
"""

from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from core.agent.permissions.permission_policy import PermissionScope, path_within

# Control characters and the Unicode spaces Pi rewrites before resolving a path.
# A path containing them could name a different file for Pi than for the host.
_AMBIGUOUS = re.compile(r"[\x00-\x1f\x7f  -​    　﻿]")
_HASH_CHUNK = 1024 * 1024
_SCAN_LIMIT = 20000
# stat.IO_REPARSE_TAG_MOUNT_POINT, which only Windows builds of Python define.
_JUNCTION_TAG = 0xA0000003


def canonical_path(raw: object, base: str | os.PathLike | None = None) -> str | None:
    """Absolute real path named by ``raw`` (relative to ``base``), or ``None``.

    ``~`` expands to the user's home like Pi does; URLs, empty values and
    ambiguous characters are refused instead of guessed.
    """
    if not isinstance(raw, str) or not raw or raw != raw.strip():
        return None
    if _AMBIGUOUS.search(raw) or raw.lower().startswith("file:"):
        return None
    if raw == "~" or raw.startswith(("~/", "~\\")):
        raw = str(Path.home()) + raw[1:]
    path = Path(raw)
    if not path.is_absolute():
        if base is None:
            return None
        path = Path(base) / path
    try:
        return os.path.realpath(path)
    except (OSError, ValueError):
        return None


def build_scope(roots: Iterable[str | os.PathLike | None]) -> PermissionScope:
    """Resolve configured roots; missing or relative entries are skipped."""
    resolved = []
    for root in roots:
        if not root:
            continue
        path = canonical_path(os.fspath(root))
        if path and os.path.isdir(path):
            resolved.append(path)
    return PermissionScope.of(resolved)


def file_identity(path: str) -> str | None:
    """Device and inode of an existing file (hard links share one identity)."""
    try:
        stat = os.stat(path)
    except OSError:
        return None
    return f"{stat.st_dev}:{stat.st_ino}" if stat.st_ino else None


def same_target(path: str, identity: str | None, other: str) -> bool:
    """Whether ``other`` names the file bound as ``path``/``identity``."""
    if os.path.normcase(path) == os.path.normcase(other):
        return True
    current = file_identity(other)
    return identity is not None and current is not None and current == identity


@dataclass(frozen=True)
class FileVersion:
    """Content version of a file: existence, size, modification time and digest."""

    exists: bool
    size: int | None = None
    mtime_ns: int | None = None
    sha256: str | None = None

    def same_content(self, other: FileVersion) -> bool:
        if not self.exists or not other.exists:
            return self.exists == other.exists
        return self.size == other.size and self.sha256 == other.sha256

    def to_record(self) -> dict:
        return {
            "exists": self.exists,
            "size": self.size,
            "mtimeNs": self.mtime_ns,
            "sha256": self.sha256,
        }

    @classmethod
    def from_record(cls, value: dict | None) -> FileVersion:
        value = value or {}
        return cls(
            exists=bool(value.get("exists")),
            size=value.get("size"),
            mtime_ns=value.get("mtimeNs"),
            sha256=value.get("sha256"),
        )


def read_version(path: str) -> FileVersion:
    try:
        stat = os.stat(path)
        if not os.path.isfile(path):
            return FileVersion(True, stat.st_size, stat.st_mtime_ns, None)
        digest = hashlib.sha256()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(_HASH_CHUNK), b""):
                digest.update(chunk)
        return FileVersion(True, stat.st_size, stat.st_mtime_ns, digest.hexdigest())
    except FileNotFoundError:
        return FileVersion(False)
    except OSError:
        # Unreadable: exists, but no digest, so it never matches a known version.
        return FileVersion(True)


def read_bytes(path: str, limit: int) -> bytes | None:
    """The file's bytes when it is a regular file of at most ``limit`` bytes."""
    try:
        if not os.path.isfile(path) or os.path.getsize(path) > limit:
            return None
        with open(path, "rb") as handle:
            body = handle.read(limit + 1)
    except OSError:
        return None
    return body if len(body) <= limit else None


def _is_link(path: str) -> bool:
    """A symbolic link or a Windows junction (``os.path.isjunction`` needs Python 3.12)."""
    if os.path.islink(path):
        return True
    try:
        return getattr(os.lstat(path), "st_reparse_tag", 0) == _JUNCTION_TAG
    except FileNotFoundError:  # gone since the folder was listed
        return False


def links_leave_scope(directory: str, scope: PermissionScope) -> bool | None:
    """Whether a link below ``directory`` resolves outside ``scope``.

    Returns ``None`` when the walk exceeds its bound or cannot be completed,
    which callers must treat like an escape (confirmation, never allow).
    """
    if not os.path.isdir(directory):
        return False
    seen = 0
    try:
        for current, dirs, files in os.walk(directory, followlinks=False, onerror=_raise):
            for name in (*dirs, *files):
                seen += 1
                if seen > _SCAN_LIMIT:
                    return None
                entry = os.path.join(current, name)
                if _is_link(entry):
                    target = os.path.realpath(entry)
                    if not scope.contains(target):
                        return True
            dirs[:] = [name for name in dirs if not _is_link(os.path.join(current, name))]
    except OSError:
        return None
    return False


def _raise(error: OSError) -> None:
    raise error


def within_any(path: str, roots: Iterable[str]) -> bool:
    return any(path_within(path, root) for root in roots)


__all__ = [
    "FileVersion",
    "build_scope",
    "canonical_path",
    "file_identity",
    "links_leave_scope",
    "read_bytes",
    "read_version",
    "same_target",
    "within_any",
]
