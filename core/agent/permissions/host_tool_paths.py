"""Arguments of the assistant's app operations that name local files or folders.

Pure data and functions. The host resolves every path named here to its real
path, decides it against the task's authorized folders with the same rule as
the executor's own read tools (``application.agent.permissions.check_host_tool_paths``),
and runs the operation on exactly the paths it checked (``pin_paths``).

Declared (``body`` fields; tests keep the table in step with the bridge's
operation allowlist):

- ``files.browse``: ``path`` is listed (a file lists the folder it is in);
  without a path the task's workspace is listed, like the executor's ``ls``;
- ``characters.sprites.import``: ``paths`` are image files copied into the app;
- ``characters.sprites.render``: ``referenceImage`` is read and sent to the
  image generator;
- ``characters.voice.prepare``: ``sources`` that are local files or folders
  (a folder's files are read); links and searches are not local paths.

Not declared, because the call reads no local file the model names:
``logs.read`` (the bridge only reads below the app's own folder),
``characters.sprites.plan`` (``referenceImage`` only says that one exists),
``characters.save`` (stores the character's resource references as given),
the plugin operations (their values are the plugin's own) and the operations
without any path.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

_LINK = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*://")
_SEARCHES = ("bilisearch", "ytsearch")


def is_local_source(value: str) -> bool:
    """Whether a voice source names a local file or folder, not a link or a
    search (as ``application.characters.voice.pipeline`` tells them apart)."""
    return not value.startswith(_SEARCHES) and not _LINK.match(value)


@dataclass(frozen=True)
class PathArgument:
    """One ``body`` field of an app operation that names local paths."""

    field: str
    many: bool = False
    """A list of paths; a single string is one path."""
    lists_folder: bool = False
    """The folder named, or the folder of a file named, is listed."""
    reads_folder: bool = False
    """The files in a folder named are read, so links below it are checked."""
    default: str | None = None
    """The path used when the field is missing or empty; ``None``: no path."""
    local: Callable[[str], bool] | None = None
    """Which values are local paths; ``None``: every value."""


@dataclass(frozen=True)
class NamedPath:
    """A local path as the call names it (stripped, like the bridge reads it)."""

    argument: PathArgument
    raw: str
    index: int | None = None
    """Position in a list field; ``None`` for a single value."""


HOST_TOOL_PATHS: Mapping[tuple[str, str], tuple[PathArgument, ...]] = {
    ("shinsekai.bridge.read", "files.browse"): (
        PathArgument("path", lists_folder=True, default="."),
    ),
    ("shinsekai.bridge.write", "characters.sprites.import"): (
        PathArgument("paths", many=True),
    ),
    ("shinsekai.bridge.write", "characters.sprites.render"): (
        PathArgument("referenceImage"),
    ),
    ("shinsekai.bridge.write", "characters.voice.prepare"): (
        PathArgument("sources", many=True, reads_folder=True, local=is_local_source),
    ),
}


def named_paths(tool_name: str, arguments: object) -> tuple[NamedPath, ...] | None:
    """The local paths a host tool call names, in order.

    ``None`` when a declared field holds something that is neither a path nor
    a list of paths, so the call cannot be checked.
    """
    if not isinstance(arguments, Mapping):
        return ()
    declared = HOST_TOOL_PATHS.get((tool_name, arguments.get("operation")))
    if not declared:
        return ()
    body = arguments.get("body")
    body = body if isinstance(body, Mapping) else {}
    found: list[NamedPath] = []
    for argument in declared:
        value = body.get(argument.field)
        if argument.many and isinstance(value, list):
            items = list(enumerate(value))
        elif isinstance(value, str) or not value:
            items = [(None, value or "")]
        else:
            return None
        for index, item in items:
            if not isinstance(item, str):
                return None
            raw = item.strip()
            if not raw:
                if argument.default is None:
                    continue  # The bridge skips empty entries too.
                raw = argument.default
            if argument.local is None or argument.local(raw):
                found.append(NamedPath(argument, raw, index))
    return tuple(found)


def pin_paths(
    arguments: Mapping, paths: Sequence[NamedPath], targets: Sequence[str]
) -> dict:
    """A copy of ``arguments`` with each named path replaced by its checked target."""
    if len(paths) != len(targets):
        raise ValueError("Every named path needs its checked target")
    body = arguments.get("body")
    body = {
        key: list(value) if isinstance(value, list) else value
        for key, value in (body.items() if isinstance(body, Mapping) else ())
    }
    for path, target in zip(paths, targets):
        if path.index is None:
            body[path.argument.field] = target
        else:
            body[path.argument.field][path.index] = target
    return {**arguments, "body": body}


__all__ = [
    "HOST_TOOL_PATHS",
    "NamedPath",
    "PathArgument",
    "is_local_source",
    "named_paths",
    "pin_paths",
]
