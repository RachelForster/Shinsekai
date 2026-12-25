"""Claude Code's tools as the host gate sees them, and its to-do list as the task's plan.

Each file or shell tool maps to one of Pi's gate tools with Pi's argument names;
the gate's checked path goes back into the tool's own field. Every other tool
(MCP servers, skills, web, subagents, the to-do list...) is left to Claude Code's
own permission rules; the work window shows it under its own name.
"""

from __future__ import annotations

import re
import uuid

from sdk.agent import AgentInputOption, AgentInputRequest

GATED = {
    "Read": "read",
    "Write": "write",
    "Edit": "edit",
    "MultiEdit": "edit",
    "Grep": "grep",
    "Glob": "find",
    "LS": "ls",
    "Bash": "bash",
    "PowerShell": "powershell",
}
_PATH_FIELD = {
    "Read": "file_path",
    "Write": "file_path",
    "Edit": "file_path",
    "MultiEdit": "file_path",
    "Grep": "path",
    "Glob": "path",
    "LS": "path",
}
TASK_LIST_TOOLS = ("TaskCreate", "TaskUpdate", "TaskGet", "TaskList")
QUIET_TOOLS = frozenset((*TASK_LIST_TOOLS, "TodoWrite", "ExitPlanMode", "EnterPlanMode", "ToolSearch"))
"""Bookkeeping that the work window does not list as a step of work."""
_TARGET_FIELDS = ("url", "query", "description", "file_path", "notebook_path", "path", "command", "pattern", "skill")
"""Where an ungated tool's input names what it works on, in order of preference."""
TARGET_LIMIT = 200
ASK_TOOL = "AskUserQuestion"
EXIT_PLAN_TOOL = "ExitPlanMode"
_DESCRIPTION_LIMIT = 80
"""Option descriptions up to this length are shown after the label."""
_REPLY_SEPARATORS = re.compile(r"[,，、;；\n]")
_BACKGROUND = "run_in_background"
_TASK_ID = re.compile(r"#(\w+)")


def _edit(edit: object) -> dict:
    edit = edit if isinstance(edit, dict) else {}
    return {"oldText": edit.get("old_string"), "newText": edit.get("new_string")}


def gate_call(name: str, tool_input: dict) -> tuple[str, dict] | None:
    """The gate tool and its arguments for one call; ``None`` when the gate has no such tool."""
    tool = GATED.get(name)
    if tool is None:
        return None
    if tool in ("bash", "powershell"):
        return tool, {"command": tool_input.get("command")}
    if tool in ("read", "write", "edit"):
        arguments = {"path": tool_input.get(_PATH_FIELD[name])}
    else:
        arguments = {key: tool_input[key] for key in ("pattern", "path", "glob") if tool_input.get(key) is not None}
    if name == "Write":
        arguments["content"] = tool_input.get("content")
    elif name == "Edit":
        arguments["edits"] = [_edit(tool_input)]
    elif name == "MultiEdit":
        edits = tool_input.get("edits")
        arguments["edits"] = [_edit(edit) for edit in edits] if isinstance(edits, list) else []
    return tool, arguments


def updated_input(name: str, tool_input: dict, arguments: dict | None) -> dict:
    """A gated call's own input with the path (and Grep filter) the gate checked.

    Commands run in the foreground: the gate settles a call when its result
    comes, and a background command would outlive that.
    """
    updated = dict(tool_input)
    if GATED.get(name) in ("bash", "powershell"):
        updated.pop(_BACKGROUND, None)
    if arguments:
        field = _PATH_FIELD.get(name)
        if field and isinstance(arguments.get("path"), str):
            updated[field] = arguments["path"]
        if name == "Grep" and isinstance(arguments.get("glob"), str):
            updated["glob"] = arguments["glob"]
    return updated


def _one_line(text: str, limit: int = TARGET_LIMIT) -> str:
    line = " ".join(text.split())
    return line if len(line) <= limit else line[: limit - 1] + "…"


def _short_target(tool_input: dict) -> str:
    """What an ungated call works on: a URL, a query or its first text argument, on one line."""
    named = (tool_input.get(field) for field in _TARGET_FIELDS)
    texts = (value for value in tool_input.values() if isinstance(value, str))
    return _one_line(next((value for value in (*named, *texts) if isinstance(value, str) and value.strip()), ""))


def _questions(tool_input: dict) -> list[dict]:
    items = tool_input.get("questions")
    items = items if isinstance(items, list) else []
    return [item for item in items if isinstance(item, dict) and str(item.get("question") or "").strip()]


def question_cards(tool_input: dict) -> list[tuple[str, AgentInputRequest, dict[str, str], bool]]:
    """Each ``AskUserQuestion`` question: its text, the card that asks it, its labels by reply, multi-select.

    The card shows options as buttons and returns one option's value, or takes
    typed text when it has none. A single choice offers the options (``o1``,
    ``o2``...); a multiple choice lists them numbered in the question, and the
    typed reply names them by number or label, separated by commas.
    """
    cards = []
    for item in _questions(tool_input):
        text = str(item["question"]).strip()
        header = " ".join(str(item.get("header") or "").split())
        multi = item.get("multiSelect") is True
        labels: dict[str, str] = {}
        options, lines = [], []
        raw = item.get("options") if isinstance(item.get("options"), list) else []
        for option in raw:
            label = " ".join(str(option.get("label") or "").split()) if isinstance(option, dict) else ""
            if not label:
                continue
            number = len(lines) + 1
            description = " ".join(str(option.get("description") or "").split())
            shown = f"{label} — {description}" if description and len(description) <= _DESCRIPTION_LIMIT else label
            lines.append(f"{number}. {shown}")
            labels[str(number) if multi else f"o{number}"] = label
            if not multi:
                options.append(AgentInputOption(value=f"o{number}", label=shown))
        question = f"{header}: {text}" if header else text
        if multi and lines:
            question += "\n" + "\n".join(lines)
        request = AgentInputRequest(
            input_request_id="ask-" + uuid.uuid4().hex, kind="question", question=question, options=tuple(options)
        )
        cards.append((text, request, labels, multi))
    return cards


def _pick(labels: dict[str, str], reply: str) -> str:
    reply = reply.strip().rstrip(".")
    if reply in labels:
        return labels[reply]
    return next((label for label in labels.values() if label.casefold() == reply.casefold()), reply)


def chosen(labels: dict[str, str], value: object, multi: bool = False) -> str | None:
    """The answer as Claude Code expects it: the chosen labels joined by ", ", or the text as typed."""
    if isinstance(value, str) and multi:
        value = _REPLY_SEPARATORS.split(value)
    values = value if isinstance(value, list) else [value]
    picked = [_pick(labels, item) for item in values if isinstance(item, str) and item.strip()]
    return ", ".join(picked) or None


def plan_title(tool_input: dict) -> str:
    """The first line of the plan Claude Code wants to carry out."""
    plan = tool_input.get("plan")
    for line in plan.splitlines() if isinstance(plan, str) else ():
        line = line.strip().lstrip("#*-> ").strip()
        if line:
            return _one_line(line)
    return ""


def activity(name: str, tool_input: dict) -> tuple[str, str] | None:
    """The work window's name and target for a call; ``None`` for bookkeeping."""
    if name in QUIET_TOOLS:
        return None
    tool = GATED.get(name)
    if name == ASK_TOOL:
        first = next(iter(_questions(tool_input)), {})
        return name, _one_line(str(first.get("question") or ""))
    if tool is None:
        return name or "tool", _short_target(tool_input)
    if tool in ("bash", "powershell"):
        target = tool_input.get("command")
    else:
        target = tool_input.get(_PATH_FIELD[name]) or tool_input.get("pattern")
    return tool, target if isinstance(target, str) else ""


class AgentPlan:
    """The agent's own to-do list, from ``TodoWrite`` or the ``TaskCreate`` family."""

    def __init__(self) -> None:
        self.steps: dict[str, list[str]] = {}
        """Task-list id -> [title, status]."""
        self.pending: dict[str, tuple[str, dict]] = {}

    def before(self, call_id: str, name: str, tool_input: dict) -> list[tuple[str, str]] | None:
        """Steps to show as the call runs; ``None`` when the list does not change yet."""
        if name == "TodoWrite":
            todos = tool_input.get("todos")
            if not isinstance(todos, list):
                return None
            return [
                (str(todo.get("content") or ""), str(todo.get("status") or ""))
                for todo in todos
                if isinstance(todo, dict)
            ]
        if name in ("TaskCreate", "TaskUpdate"):
            self.pending[call_id] = (name, tool_input)
        return None

    def after(self, call_id: str, result: str, *, failed: bool) -> list[tuple[str, str]] | None:
        """Steps after a ``TaskCreate``/``TaskUpdate`` call finished; ``None`` if nothing changed."""
        name, tool_input = self.pending.pop(call_id, ("", {}))
        if not name or failed:
            return None
        if name == "TaskCreate":
            found = _TASK_ID.search(result)
            if found is None:
                return None
            self.steps[found.group(1)] = [str(tool_input.get("subject") or ""), "pending"]
        else:
            task_id = str(tool_input.get("taskId") or "")
            step = self.steps.get(task_id)
            if step is None:
                return None
            if tool_input.get("status") == "deleted":
                del self.steps[task_id]
            else:
                for index, key in ((0, "subject"), (1, "status")):
                    if isinstance(tool_input.get(key), str):
                        step[index] = tool_input[key]
        return [(title, status) for title, status in self.steps.values()]


__all__ = [
    "ASK_TOOL",
    "AgentPlan",
    "EXIT_PLAN_TOOL",
    "GATED",
    "QUIET_TOOLS",
    "activity",
    "chosen",
    "gate_call",
    "plan_title",
    "question_cards",
    "updated_input",
]
