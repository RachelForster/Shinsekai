"""How an ACP tool call maps to gate checks and to a work-window line.

Commands, edits, reads, deletes and moves (``GATED_KINDS``) become the gate's own
tools; a delete or move is checked as the shell command that would do the same.
Every other kind (search, fetch, MCP tools...) is a step the program's own
settings want confirmed, described by ``step_label`` and ``describe``.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

COMMAND_KEYS = ("CommandLine", "commandLine", "command_line", "command", "cmd")
CWD_KEYS = ("Cwd", "cwd", "workdir", "workingDirectory", "working_directory")
PATH_KEYS = ("path", "AbsolutePath", "file_path", "filePath", "TargetFile", "DirectoryPath")
SOURCE_KEYS = ("source", "src", "from", "sourcePath", "SourcePath", "oldPath")
DESTINATION_KEYS = ("destination", "dst", "to", "destinationPath", "DestinationPath", "TargetPath", "newPath")
SUMMARY_KEYS = ("query", "Query", "url", "Url", "pattern", "Pattern", "SearchPath", "path", "name")
GATED_KINDS = ("execute", "edit", "read", "delete", "move")
"""Kinds the gate checks as its own tools; every other kind goes to ``gate.confirm``."""
TARGET_LIMIT = 160
_NAMES = {
    "read": "read",
    "edit": "edit",
    "delete": "delete",
    "move": "move",
    "search": "grep",
    "fetch": "fetch",
    "think": "think",
}


def _raw_input(call: dict) -> object:
    raw = call.get("rawInput")
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except ValueError:
            return raw
    return raw


def shell_tool(raw: object = None) -> str:
    """The gate's shell tool for a command: these programs use PowerShell on Windows."""
    if isinstance(raw, dict):
        hint = str(raw.get("shell") or raw.get("Shell") or "").lower()
        if "bash" in hint or hint in ("sh", "zsh"):
            return "bash"
        if "pwsh" in hint or "powershell" in hint:
            return "powershell"
    return "powershell" if os.name == "nt" else "bash"


def command_of(raw: object) -> str | None:
    if isinstance(raw, str):
        return raw.strip() or None
    if not isinstance(raw, dict):
        return None
    for key in COMMAND_KEYS:
        value = raw.get(key)
        if isinstance(value, list) and value and all(isinstance(part, str) for part in value):
            value = " ".join(value)
        if isinstance(value, str) and value.strip():
            return value
    return None


def command_in(raw: object, command: str, workspace: Path, shell: str) -> str:
    """The command as the gate should see it: with the folder it runs in when that differs."""
    cwd = next((raw.get(key) for key in CWD_KEYS if isinstance(raw, dict) and raw.get(key)), None)
    if not isinstance(cwd, str) or _same_path(workspace / cwd, workspace):
        return command
    if shell == "powershell":
        return f"Set-Location -LiteralPath {_quoted(cwd, shell)}; {command}"
    return f"cd {_quoted(cwd, shell)} && {command}"


def _same_path(path: Path, other: Path) -> bool:
    try:
        return os.path.normcase(os.path.realpath(path)) == os.path.normcase(os.path.realpath(other))
    except (OSError, ValueError):
        return False


def _locations(call: dict) -> list[str]:
    found = []
    for location in call.get("locations") or []:
        path = location.get("path") if isinstance(location, dict) else None
        if isinstance(path, str) and path and path not in found:
            found.append(path)
    return found


def _first(raw: object, keys: tuple[str, ...]) -> str | None:
    if isinstance(raw, dict):
        for key in keys:
            value = raw.get(key)
            if isinstance(value, str) and value.strip():
                return value
    return None


def _paths(call: dict) -> list[str]:
    """The files a call names: its locations, else a path in its input."""
    found = _locations(call)
    if not found:
        path = _first(_raw_input(call), PATH_KEYS)
        found = [path] if path else []
    return found


def _quoted(path: str, shell: str) -> str:
    return "'" + path.replace("'", "''" if shell == "powershell" else "'\\''") + "'"


def _file_command(kind: str, call: dict) -> tuple[str, str] | None:
    """A delete or move as the shell command that would do the same, for the gate to judge."""
    shell = shell_tool()
    if kind == "delete":
        paths = _paths(call)
        if not paths:
            return None
        if shell == "powershell":
            return shell, "Remove-Item -LiteralPath " + ", ".join(_quoted(path, shell) for path in paths)
        return shell, "rm -- " + " ".join(_quoted(path, shell) for path in paths)
    raw, locations = _raw_input(call), _locations(call)
    source = _first(raw, SOURCE_KEYS) or (locations[0] if locations else None)
    destination = _first(raw, DESTINATION_KEYS) or (locations[1] if len(locations) > 1 else None)
    if not source or not destination:
        return None
    if shell == "powershell":
        return shell, f"Move-Item -LiteralPath {_quoted(source, shell)} -Destination {_quoted(destination, shell)}"
    return shell, f"mv -- {_quoted(source, shell)} {_quoted(destination, shell)}"


def gate_calls(call: dict, workspace: Path) -> list[tuple[str, dict]] | None:
    """The gate checks for a call of a gated kind; ``None`` when it cannot be mapped."""
    kind = call.get("kind")
    raw = _raw_input(call)
    if kind == "execute":
        command = command_of(raw)
        if command is None:
            return None
        shell = shell_tool(raw)
        return [(shell, {"command": command_in(raw, command, workspace, shell)})]
    if kind in ("delete", "move"):
        mapped = _file_command(kind, call)
        return [(mapped[0], {"command": mapped[1]})] if mapped else None
    if kind == "edit":
        diffs = [item for item in call.get("content") or [] if isinstance(item, dict) and item.get("type") == "diff"]
        by_path: dict[str, list[dict]] = {}
        for diff in diffs:
            if not isinstance(diff.get("path"), str) or not isinstance(diff.get("newText"), str):
                return None
            by_path.setdefault(diff["path"], []).append(diff)
        calls = []
        for path, items in by_path.items():
            if len(items) == 1 and not items[0].get("oldText"):
                calls.append(("write", {"path": path, "content": items[0]["newText"]}))
                continue
            if any(not isinstance(item.get("oldText"), str) or not item["oldText"] for item in items):
                return None
            edits = [{"oldText": item["oldText"], "newText": item["newText"]} for item in items]
            calls.append(("edit", {"path": path, "edits": edits}))
        return calls or None
    if kind == "read":
        return [("ls" if os.path.isdir(path) else "read", {"path": path}) for path in _paths(call)] or None
    return None


def _short_target(call: dict) -> str:
    """A short line for the work window: the title, else the gist of the input."""
    text = str(call.get("title") or "").strip()
    raw = _raw_input(call)
    if not text:
        text = _first(raw, SUMMARY_KEYS) or ""
    if not text and raw:
        text = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
    return short_line(text)


def short_line(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= TARGET_LIMIT else text[: TARGET_LIMIT - 1] + "…"


def describe(call: dict) -> tuple[str, str]:
    """Activity name and target for a tool call, in the gate's words."""
    kind = call.get("kind") or "other"
    raw = _raw_input(call)
    if kind == "execute":
        return shell_tool(raw), command_of(raw) or _short_target(call)
    paths = _paths(call) if kind in GATED_KINDS else _locations(call)
    name = _NAMES.get(kind, "tool")
    if kind == "edit" and any(
        isinstance(item, dict) and item.get("type") == "diff" and not item.get("oldText")
        for item in call.get("content") or []
    ):
        name = "write"
    if kind == "read" and paths and os.path.isdir(paths[0]):
        name = "ls"
    return name, paths[0] if paths else _short_target(call)


def pick_option(options: object, kind: str) -> str | None:
    for option in options if isinstance(options, list) else []:
        if isinstance(option, dict) and option.get("kind") == kind and option.get("optionId") is not None:
            return option["optionId"]
    return None


def step_label(call: dict) -> str:
    """What to call a step of an ungated kind: its kind, or the tool's title for MCP and others."""
    kind = call.get("kind")
    if kind in ("search", "fetch", "think"):
        return kind
    return " ".join(str(call.get("title") or "").split())[:200] or str(kind or "tool")


__all__ = [
    "GATED_KINDS",
    "command_in",
    "command_of",
    "describe",
    "gate_calls",
    "pick_option",
    "shell_tool",
    "short_line",
    "step_label",
]
