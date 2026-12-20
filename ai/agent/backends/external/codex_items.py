"""Reads Codex app-server items and approvals in the host gate's terms.

Pure mapping, no I/O: which gate tool a command or file change is, the
``{oldText, newText}`` edits a unified diff stands for, what the work window
shows for an item, the questions an MCP form asks, the turn's token count and
whether an error means signing in.
"""

from __future__ import annotations

import os
import re
import shlex
from collections.abc import Mapping

DEFAULT_SHELL = "powershell" if os.name == "nt" else "bash"
"""Codex runs a bare command string in the user's default shell."""

_POWERSHELL = ("powershell", "pwsh")
_POSIX_SHELLS = ("bash", "sh", "zsh", "dash")
_FIRST_WORD = re.compile(r"\s*(?:\"([^\"]*)\"|'([^']*)'|(\S+))")
_HUNK = re.compile(r"@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@")
_DIFF_HEADER = ("--- ", "+++ ", "diff ", "index ", "new file mode", "deleted file mode")
_AUTH = re.compile(
    r"\b(401|unauthori[sz]ed|log\s?in|logged\s+out|sign\s?in|authenticat\w*|auth)\b", re.IGNORECASE
)
_LIMITS = (
    "contextWindowExceeded",
    "sessionBudgetExceeded",
    "usageLimitExceeded",
    "apiKeySpendLimitExceeded",
    "projectSpendLimitExceeded",
    "organizationSpendLimitExceeded",
    "rateLimitExceeded",
)
_PLAN_STATUS = {"pending": "pending", "inProgress": "in_progress", "completed": "completed"}
TARGET_LIMIT = 160
_LIST_SEPARATOR = re.compile(r"[,;\n\u3001\uff0c]+")
_NAMED_TOOL = re.compile(r"tool\s+[\"'`]([^\"'`]+)[\"'`]")


# ----- commands ----------------------------------------------------------------


def _program(word: str) -> str:
    name = word.replace("\\", "/").rsplit("/", 1)[-1].lower()
    return name[:-4] if name.endswith(".exe") else name


def shell_call(command: str) -> tuple[str, str]:
    """The gate tool and the script for a command Codex wants to run.

    Codex may report the shell wrapper (``powershell.exe -Command '...'``,
    ``/bin/bash -lc '...'``); the gate judges the script inside it. Anything
    less plain keeps the whole command, which the gate reads more strictly.
    """
    first = _FIRST_WORD.match(command)
    program = _program(next((part for part in first.groups() if part is not None), "")) if first else ""
    if program in _POWERSHELL:
        tool, flag = "powershell", re.compile(r"-c(ommand)?", re.IGNORECASE)
    elif program in _POSIX_SHELLS:
        tool, flag = "bash", re.compile(r"-[a-z]*c[a-z]*")
    else:
        return DEFAULT_SHELL, command
    try:
        words = shlex.split(command[first.end():], posix=True)
    except ValueError:
        return tool, command
    for index, word in enumerate(words[:-1]):
        if flag.fullmatch(word):
            rest = words[index + 1:]
            return tool, rest[0] if len(rest) == 1 else command
    return tool, command


def _same_folder(first: object, second: object) -> bool:
    return os.path.normcase(os.path.normpath(str(first))) == os.path.normcase(os.path.normpath(str(second)))


def in_folder(tool: str, script: str, cwd: object, workspace: object) -> str:
    """The script as the gate must see it: with the folder it runs in when that is not the workspace."""
    if not cwd or _same_folder(cwd, workspace):
        return script
    if tool == "powershell":
        return "Set-Location -LiteralPath '" + str(cwd).replace("'", "''") + "'; " + script
    return "cd " + shlex.quote(str(cwd)) + " && " + script


# ----- file changes ------------------------------------------------------------


def hunk_edits(diff: str) -> list[dict] | None:
    """Each unified-diff hunk as ``{oldText, newText}``; ``None`` when the text is no such diff."""
    lines = diff.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    edits: list[dict] = []
    old: list[str] = []
    new: list[str] = []
    last: tuple[list[str], ...] = ()
    started = False
    for body in lines:
        if body.startswith("@@"):
            if not _HUNK.match(body):
                return None
            if started:
                edits.append({"oldText": "".join(old), "newText": "".join(new)})
            started, old, new, last = True, [], [], ()
            continue
        if not started:
            if body.startswith(_DIFF_HEADER) or not body.strip():
                continue
            return None
        if body.startswith("\\"):
            for side in last:  # "\ No newline at end of file" belongs to the line before it.
                if side and side[-1].endswith("\n"):
                    side[-1] = side[-1][:-1]
            continue
        if body in ("", "\r"):  # A blank context line that lost its leading space.
            tag, text = " ", body + "\n"
        else:
            tag, text = body[:1], body[1:] + "\n"
        if tag == " ":
            old.append(text)
            new.append(text)
            last = (old, new)
        elif tag == "-":
            old.append(text)
            last = (old,)
        elif tag == "+":
            new.append(text)
            last = (new,)
        else:
            return None
    if started:
        edits.append({"oldText": "".join(old), "newText": "".join(new)})
    return edits or None


def _quoted(path: str) -> str:
    return "'" + path.replace("'", "''") + "'"


def change_calls(change: Mapping) -> list[tuple[str, dict]] | None:
    """One changed file as gate calls ``(tool, arguments)``; ``None`` when it cannot be read.

    Deleting and moving are what a PowerShell command would do, so the user's
    permission level judges them as such.
    """
    path = str(change.get("path") or "")
    kind = change.get("kind") if isinstance(change.get("kind"), Mapping) else {}
    diff = change.get("diff") if isinstance(change.get("diff"), str) else ""
    if not path:
        return None
    if kind.get("type") == "add":
        return [("write", {"path": path, "content": diff})]
    if kind.get("type") == "delete":
        return [("powershell", {"command": f"Remove-Item -LiteralPath {_quoted(path)}"})]
    if kind.get("type") != "update":
        return None
    calls = []
    if diff.strip():
        edits = hunk_edits(diff)
        # An edit the host cannot predict is still checked; it is verified from the file later.
        calls.append(("edit", {"path": path, "edits": edits if edits else diff}))
    if kind.get("move_path"):
        move = f"Move-Item -LiteralPath {_quoted(path)} -Destination {_quoted(str(kind['move_path']))}"
        calls.append(("powershell", {"command": move}))
    return calls or None


def legacy_command(params: Mapping) -> dict:
    """An old-style command approval (an argument list) in the shape of the current one."""
    argv = params.get("command")
    words = [str(word) for word in argv] if isinstance(argv, list) else []
    return {"itemId": params.get("callId"), "command": shlex.join(words) if words else None, "cwd": params.get("cwd")}


def legacy_changes(params: Mapping) -> list[dict]:
    """An old-style patch approval's files in the shape of current file changes."""
    files = params.get("fileChanges") if isinstance(params.get("fileChanges"), Mapping) else {}
    return [
        {
            "path": str(path),
            "kind": {"type": change.get("type"), "move_path": change.get("move_path")},
            "diff": change.get("unified_diff") if change.get("type") == "update" else change.get("content"),
        }
        for path, change in files.items()
        if isinstance(change, Mapping)
    ]


# ----- the work window ---------------------------------------------------------


def _short(*parts: object, limit: int = TARGET_LIMIT) -> str:
    text = " ".join(" ".join(str(part).split()) for part in parts if part not in (None, ""))
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _first_text(arguments: object) -> str:
    if isinstance(arguments, Mapping):
        return next((value for value in arguments.values() if isinstance(value, str) and value.strip()), "")
    return ""


def item_tool(item: Mapping, workspace: object = None) -> tuple[str, str] | None:
    """The name and a short target the work window shows for an item that does something."""
    kind = item.get("type")
    if kind == "commandExecution":
        tool, script = shell_call(str(item.get("command") or ""))
        return tool, in_folder(tool, script, item.get("cwd"), workspace) if workspace else script
    if kind == "fileChange":
        changes = [change for change in item.get("changes") or [] if isinstance(change, Mapping)]
        adds = all((change.get("kind") or {}).get("type") == "add" for change in changes)
        return ("write" if changes and adds else "edit"), ", ".join(str(change.get("path")) for change in changes)
    if kind == "mcpToolCall":
        server, detail = str(item.get("server") or ""), _first_text(item.get("arguments"))
        return str(item.get("tool") or "mcp"), _short(f"{server}: {detail}" if server and detail else server or detail)
    if kind == "dynamicToolCall":
        return str(item.get("tool") or "tool"), _short(_first_text(item.get("arguments")))
    if kind == "webSearch":
        action = item.get("action") if isinstance(item.get("action"), Mapping) else {}
        return "web_search", _short(item.get("query") or action.get("query") or action.get("url"))
    if kind == "imageView":
        return "view_image", _short(item.get("path"))
    if kind == "imageGeneration":
        return "image_generation", _short(item.get("revisedPrompt"))
    if kind == "collabAgentToolCall":
        return "agent", _short(item.get("prompt"))
    return None


def item_failed(item: Mapping) -> bool:
    if item.get("status") in ("failed", "declined", "interrupted"):
        return True
    if item.get("type") == "commandExecution":
        return item.get("exitCode") not in (None, 0)
    return item.get("type") == "dynamicToolCall" and item.get("success") is False


def plan_steps(params: Mapping) -> list[tuple[str, str]]:
    steps = [step for step in params.get("plan") or [] if isinstance(step, Mapping)]
    return [(str(step.get("step") or ""), _PLAN_STATUS.get(step.get("status"), "pending")) for step in steps]


# ----- MCP forms -----------------------------------------------------------------


def is_tool_approval(params: Mapping) -> bool:
    """Codex asking, as an MCP form, whether an MCP tool may run."""
    meta = params.get("_meta")
    return isinstance(meta, Mapping) and meta.get("codex_approval_kind") == "mcp_tool_call"


def tool_approval_step(params: Mapping, items: Mapping) -> tuple[str, str]:
    """The tool name and a short target for an MCP tool approval.

    The running call of that server tells the tool and its first argument;
    otherwise Codex's own question (which names the tool) stands in.
    """
    server = str(params.get("serverName") or "")
    running = [
        item for item in items.values()
        if isinstance(item, Mapping) and item.get("type") == "mcpToolCall" and str(item.get("server") or "") == server
    ]
    if running:
        item = running[-1]
        tool, detail = str(item.get("tool") or "mcp"), _first_text(item.get("arguments"))
        return tool, _short(f"{server}/{tool}" + (f": {detail}" if detail else ""))
    message = str(params.get("message") or "")
    named = _NAMED_TOOL.search(message)
    target = f"{server}: {message}" if server and message else server or message
    return (named.group(1) if named else "mcp"), _short(target)


def permission_target(asked: Mapping) -> str:
    """The extra access Codex asks for, in a few words."""
    parts = []
    files = asked.get("fileSystem") if isinstance(asked.get("fileSystem"), Mapping) else {}
    for access in ("read", "write"):
        if isinstance(files.get(access), list) and files[access]:
            parts.append(f"{access} " + ", ".join(str(path) for path in files[access]))
    for entry in files.get("entries") or []:
        where = entry.get("path") if isinstance(entry, Mapping) else None
        if isinstance(where, Mapping):
            special = where.get("value") if isinstance(where.get("value"), Mapping) else {}
            parts.append(f"{entry.get('access')} {where.get('path') or where.get('pattern') or special.get('kind')}")
    network = asked.get("network")
    if isinstance(network, Mapping) and network.get("enabled"):
        parts.append("network access")
    return _short("; ".join(parts), limit=1000) or "more access"


def _choices(field: Mapping) -> list[tuple[object, str]]:
    if field.get("type") == "boolean":
        return [(True, "Yes"), (False, "No")]
    source = field.get("items") if field.get("type") == "array" and isinstance(field.get("items"), Mapping) else field
    titled = source.get("oneOf") or source.get("anyOf")
    if isinstance(titled, list):
        return [(option.get("const"), str(option.get("title") or option.get("const"))) for option in titled
                if isinstance(option, Mapping)]
    values = source.get("enum")
    if isinstance(values, list):
        names = source.get("enumNames")
        names = names if isinstance(names, list) and len(names) == len(values) else values
        return [(value, str(name)) for value, name in zip(values, names)]
    return []


def form_fields(schema: object) -> list[dict]:
    """One question per field of an MCP form; empty when there is nothing to fill in."""
    fields = schema.get("properties") if isinstance(schema, Mapping) else None
    if not isinstance(fields, Mapping):
        return []
    required = set(schema.get("required") or [])
    return [
        {
            "key": str(key),
            "text": _short(field.get("title") or key, field.get("description")),
            "type": field.get("type"),
            "choices": _choices(field),
            "multi": field.get("type") == "array",
            "required": key in required,
        }
        for key, field in fields.items()
        if isinstance(field, Mapping)
    ]


def option_id(index: int) -> str:
    """The value of the option at ``index`` on the task card."""
    return f"o{index + 1}"


def chosen(reply: object, count: int) -> int | None:
    """The index of the option the user picked (values ``"o1"``, ``"o2"``...)."""
    match = re.fullmatch(r"o(\d+)", reply) if isinstance(reply, str) else None
    index = int(match.group(1)) - 1 if match else -1
    return index if 0 <= index < count else None


def numbered(text: str, labels: list[str]) -> str:
    """A question whose choices the user answers by typing their numbers or names."""
    return "\n".join([text, *(f"{index}. {label}" for index, label in enumerate(labels, 1))])


def picked(reply: object, labels: list[str]) -> list[int] | None:
    """The choices a typed reply names, by number or by name; ``None`` when one does not fit."""
    names = {label.strip().casefold(): index for index, label in enumerate(labels)}
    indices = []
    for part in _LIST_SEPARATOR.split(str(reply or "")):
        word = part.strip().rstrip(".")
        index = int(word) - 1 if word.isdigit() else names.get(word.casefold(), -1)
        if not 0 <= index < len(labels):
            return None
        if index not in indices:
            indices.append(index)
    return indices or None


def form_value(field: Mapping, reply: object) -> object:
    """The reply as the field's JSON value; ``None`` when it does not fit."""
    if field["choices"] and field["multi"]:
        indices = picked(reply, [label for _, label in field["choices"]])
        return None if indices is None else [field["choices"][index][0] for index in indices]
    if field["choices"]:
        index = chosen(reply, len(field["choices"]))
        return None if index is None else field["choices"][index][0]
    text = "" if reply is None else str(reply).strip()
    if field["type"] in ("number", "integer") and text:
        try:
            number = float(text)
        except ValueError:
            return None
        if field["type"] == "number":
            return number
        return int(number) if number.is_integer() else None
    return text or None


class TurnUsage:
    """Tokens of one turn from the thread's running totals, robust to repeated reports."""

    def __init__(self) -> None:
        self.base: tuple[int, int] | None = None

    def update(self, usage: Mapping) -> tuple[int, int] | None:
        total, last = usage.get("total"), usage.get("last")
        if not isinstance(total, Mapping):
            return None
        now = (int(total.get("inputTokens") or 0), int(total.get("outputTokens") or 0))
        if self.base is None:
            last = last if isinstance(last, Mapping) else {}
            self.base = (
                now[0] - int(last.get("inputTokens") or 0),
                now[1] - int(last.get("outputTokens") or 0),
            )
        return max(0, now[0] - self.base[0]), max(0, now[1] - self.base[1])


# ----- errors ------------------------------------------------------------------


def _codes(info: object) -> list[str]:
    if isinstance(info, str):
        return [info]
    if isinstance(info, Mapping):
        found = []
        for key, value in info.items():
            found.append(str(key))
            if isinstance(value, Mapping) and value.get("httpStatusCode") is not None:
                found.append(str(value.get("httpStatusCode")))
        return found
    return []


def error_code(error: Mapping | None, text: str = "") -> str:
    """The host error code for a Codex turn error or a refused request."""
    error = error or {}
    codes = _codes(error.get("codexErrorInfo"))
    message = " ".join(str(part) for part in (error.get("message"), error.get("additionalDetails"), text) if part)
    if "unauthorized" in codes or "401" in codes or _AUTH.search(message):
        return "AUTH_REQUIRED"
    if any(code in _LIMITS for code in codes):
        return "LIMIT_EXCEEDED"
    return "BACKEND_UNAVAILABLE"


__all__ = [
    "DEFAULT_SHELL",
    "TurnUsage",
    "change_calls",
    "chosen",
    "error_code",
    "form_fields",
    "form_value",
    "hunk_edits",
    "in_folder",
    "is_tool_approval",
    "item_failed",
    "item_tool",
    "legacy_changes",
    "legacy_command",
    "numbered",
    "option_id",
    "permission_target",
    "picked",
    "plan_steps",
    "shell_call",
    "tool_approval_step",
]
