"""Arguments of a plugin tool call that name local files or folders.

Pure data and functions. A plugin tool takes flat arguments (``ToolManager``
builds its schema from the function signature) and runs in the bridge, whose
working folder is the app root, so relative paths resolve there. Which
arguments the host checks against the assistant's folders:

- declared: the plugin names them with ``@tool(paths=...)``
  (``sdk.tool_registry.declare_tool_paths``); every non-empty text value;
- otherwise a conservative guess, so that a search word is never taken for a
  path:
  - a value that can only be a local path, whatever the argument's name: a
    Windows drive path (``C:\\`` or ``C:/``), a UNC path (``\\\\server\\share``),
    the home folder (``~``, ``~/``, ``~\\``), or a ``file:`` URL (checked as
    the local file it names, passed on unchanged);
  - an argument whose name has a path word (``path``, ``file``, ``dir``,
    ``folder``... see ``PATH_WORDS``) holding a rooted path (``/x``, ``\\x``),
    or a relative path that names an existing entry under the app root
    (``PluginPath.guessed``: the host skips it otherwise, so a file name to
    create or a word like ``"pdf"`` is left alone). Links (``https:``...)
    and ``//host`` values are not taken for paths.

Not recognized, so left to the tool's own ``risk``: a POSIX absolute path in
an argument whose name has no path word, a relative path the plugin resolves
against a folder of its own, a path inside a longer text, nested values (the
bridge accepts only flat values) and other names for paths (``source``,
``target``, ``output``...) unless the plugin declares them.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from urllib.parse import urlsplit
from urllib.request import url2pathname

PATH_WORDS = frozenset(
    {
        "path",
        "paths",
        "pathname",
        "filepath",
        "filepaths",
        "file",
        "files",
        "filename",
        "filenames",
        "dir",
        "dirs",
        "dirname",
        "directory",
        "directories",
        "folder",
        "folders",
    }
)
_DRIVE = re.compile(r"^[A-Za-z]:[\\/]")
_UNC = re.compile(r"^\\\\[^\\]")
_SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]+:")  # Two letters or more: not a drive.
_CAMEL = re.compile(r"([a-z0-9])([A-Z])")
_WORD_BREAK = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class PluginPath:
    """One argument of a plugin tool call that names a local path."""

    name: str
    raw: str
    """The local path named (a ``file:`` URL decoded; ``""`` if it cannot be)."""
    guessed: bool = False
    """Only the argument's name says path: skipped unless it names an existing entry."""
    pin: bool = True
    """The tool runs on the checked real path; ``False`` keeps the value (a URL)."""


def path_words(name: str) -> frozenset[str]:
    """The words of an argument name (``filePath``, ``file_path``, ``file-path``)."""
    return frozenset(_WORD_BREAK.split(_CAMEL.sub(r"\1_\2", name).lower())) - {""}


def _file_url_path(value: str) -> str:
    """The local path a ``file:`` URL names; ``""`` for one on another host."""
    try:
        parts = urlsplit(value)
        if parts.netloc and parts.netloc.lower() != "localhost":
            return ""
        return url2pathname(parts.path)
    except (ValueError, OSError):
        return ""


def _local_only(value: str) -> bool:
    return bool(
        _DRIVE.match(value)
        or _UNC.match(value)
        or value == "~"
        or value.startswith(("~/", "~\\"))
    )


def plugin_tool_paths(
    arguments: Mapping, declared: Collection[str] = ()
) -> tuple[PluginPath, ...]:
    """The arguments of a plugin tool call that name local paths, in order."""
    found: list[PluginPath] = []
    for name, value in arguments.items():
        if not isinstance(name, str) or not isinstance(value, str) or not value.strip():
            continue
        text = value.strip()
        if text[:5].lower() == "file:":
            found.append(PluginPath(name, _file_url_path(text), pin=False))
        elif name in declared or _local_only(text):
            found.append(PluginPath(name, text))
        elif path_words(name) & PATH_WORDS and not text.startswith("//"):
            if text.startswith(("/", "\\")):
                found.append(PluginPath(name, text))
            elif not _SCHEME.match(text):
                found.append(PluginPath(name, text, guessed=True))
    return tuple(found)


def pin_plugin_paths(
    arguments: Mapping, paths: Sequence[PluginPath], targets: Sequence[str | None]
) -> dict:
    """A copy of a ``plugins.tools.invoke`` call's arguments with each checked
    plugin path replaced by its real path (``None``: left as it was)."""
    if len(paths) != len(targets):
        raise ValueError("Every plugin path needs its checked target or None")
    body = arguments.get("body")
    body = dict(body) if isinstance(body, Mapping) else {}
    inner = body.get("arguments")
    inner = dict(inner) if isinstance(inner, Mapping) else {}
    for path, target in zip(paths, targets):
        if target is not None and path.pin:
            inner[path.name] = target
    return {**arguments, "body": {**body, "arguments": inner}}


__all__ = [
    "PATH_WORDS",
    "PluginPath",
    "path_words",
    "pin_plugin_paths",
    "plugin_tool_paths",
]
