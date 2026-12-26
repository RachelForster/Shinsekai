"""Cursor's steps as the host gate sees them.

The gate judges a step in Cursor's hook (``check_step``), before Cursor runs it. A
permission request for a step that passed there is answered at once; one for a step
the hook does not cover (web search, MCP tools...) goes the usual ACP way. A change
Cursor reports without having asked ends the task.
"""

from __future__ import annotations

import os
import re

from ai.agent.backends.external.acp_calls import command_in, command_of, shell_tool, short_line
from ai.agent.backends.external.acp_tools import AcpTools
from ai.agent.backends.external.claude_code_tools import chosen, question_cards
from core.agent.ipc import fault
from sdk.agent import AgentRequestError

UPGRADE = re.compile(r"(?i)^\s*upgrade your plan to continue\W*$")
"""All that Cursor answers when the account's plan does not include the chosen model."""
TODO_TOOLS = ("updateTodos", "readTodos")
HARMLESS = ("ReadLints", "TodoWrite", "TodoRead")
CANNOT_TELL = "Shinsekai cannot tell what this step does, so it was not run."
NOT_ALLOWED = "Shinsekai did not allow this step."
WEB_TOOLS = ("WebSearch", "WebFetch")
"""Asked about twice: by the hook, then over ACP under another id."""
TARGET_FIELDS = ("url", "query", "search_term", "description", "file_path", "path", "command", "pattern")


class CursorTools(AcpTools):
    def __init__(self, *args) -> None:
        super().__init__(*args)
        self.passed: set[str] = set()
        """Cursor's ids of the steps its hook let through."""
        self.commands: list[tuple[str, str]] = []
        """(command, gate call id) let through; Cursor gives a command another id in the hook."""
        self.asked: set[str] = set()
        """Every command the hook asked about."""
        self.refused: set[str] = set()
        """Cursor's ids of the steps its hook stopped; Cursor reports those as completed."""
        self.web_passed = 0
        """Web steps the hook let through that Cursor has not asked about over ACP yet."""
        self.scratch: str | None = None
        """Where Cursor keeps long tool output for itself."""
        self.todos: dict[str, tuple[str, str]] = {}
        self.upgrade = False
        """Cursor only answered that the plan does not include the model."""

    # ----- the hook --------------------------------------------------------------

    def _planned_step(self, name: str, raw: dict) -> list[tuple[str, dict]] | None:
        path = raw.get("file_path")
        if name == "Shell":
            command, shell = command_of(raw), shell_tool(raw)
            return [(shell, {"command": command_in(raw, command, self.workspace, shell)})] if command else []
        if name in ("Read", "Write", "Delete", "LS") and (not isinstance(path, str) or not path):
            return []
        if name in ("Read", "LS"):
            return [("ls" if os.path.isdir(self.workspace / path) else "read", {"path": path})]
        if name == "Write":
            return [("write", {"path": path, "content": raw.get("content")})] if "content" in raw else []
        if name == "Delete":
            return super().planned({"kind": "delete", "rawInput": {"path": path}})
        if name == "Grep":
            fields = {"pattern": raw.get("pattern"), "path": path, "glob": raw.get("glob")}
            # Cursor looks files up by name with an empty pattern.
            tool = "grep" if fields["pattern"] else "find"
            if tool == "find":
                fields = {"pattern": fields["glob"] or "*", "path": path}
            return [(tool, {key: value for key, value in fields.items() if value})]
        return [] if not name else None

    async def check_step(self, call: dict) -> str | None:
        """Why a step may not run, or ``None`` when it may."""
        reason = await self._judge(call)
        if reason is not None:
            self.refused.add(str(call.get("tool_use_id") or ""))
        return reason

    async def _judge(self, call: dict) -> str | None:
        name = str(call.get("tool_name") or "")
        raw = call.get("tool_input") if isinstance(call.get("tool_input"), dict) else {}
        call_id = str(call.get("tool_use_id") or "")
        if name == "Shell":
            self.asked.add(str(command_of(raw)))
        if name in HARMLESS or (name == "Read" and raw.get("file_path") and not self._exists(raw["file_path"])):
            self.passed.add(call_id)  # Cursor looks for a file before it creates it.
            return None
        if name in ("Read", "Write") and self._in_scratch(raw.get("file_path")):
            self.passed.add(call_id)
            return None
        planned = self._planned_step(name, raw)
        if planned is None:
            texts = (raw.get(field) for field in TARGET_FIELDS)
            target = short_line(next((text for text in texts if isinstance(text, str) and text.strip()), ""))
            if not await self.gate.confirm(self.agent, name.removeprefix("MCP:"), target):
                return NOT_ALLOWED
            self.passed.add(call_id)
            self.web_passed += name in WEB_TOOLS
            return None
        if not planned:
            return CANNOT_TELL
        checks = [(self._gate_id(call_id), tool, args) for tool, args in planned]
        allowed, refused = await self.gate.check_batch(call_id, checks)
        if refused:
            return f"{NOT_ALLOWED} {refused}".strip()
        for gate_id, *_ in allowed:
            if name == "Shell":
                self.commands.append((str(command_of(raw)), gate_id))
            else:
                self.open.setdefault(call_id, []).append(gate_id)
        self.passed.add(call_id)
        return None

    def _exists(self, path: object) -> bool:
        return os.path.lexists(self.workspace / str(path))

    def _in_scratch(self, path: object) -> bool:
        if not self.scratch or not isinstance(path, str):
            return False
        base = os.path.normcase(os.path.realpath(self.scratch)) + os.sep
        return os.path.normcase(os.path.realpath(self.workspace / path)).startswith(base)

    # ----- ACP -------------------------------------------------------------------

    def _claim_command(self, call_id: str, call: dict) -> bool:
        """Tie a command the hook let through to the id ACP uses for it."""
        command = command_of(call.get("rawInput")) if call.get("kind") == "execute" else None
        for item in self.commands:
            if item[0] == command:
                self.commands.remove(item)
                self.open.setdefault(call_id, []).append(item[1])
                self.passed.add(call_id)
                return True
        return False

    def allowed_already(self, call_id: str, call: dict) -> bool:
        if call.get("kind") in ("search", "fetch") and self.web_passed:
            self.web_passed -= 1
            return True
        return call_id in self.passed or self._claim_command(call_id, call)

    def ready(self, call: dict) -> bool:
        raw = call.get("rawInput")
        if isinstance(raw, dict) and raw.get("_toolName") in TODO_TOOLS:
            return False  # The step list shows it.
        return bool(raw) or call.get("status") != "pending"

    def failed(self, call: dict) -> bool:
        output = call.get("rawOutput")
        if super().failed(call) or call.get("toolCallId") in self.refused:
            return True
        return isinstance(output, dict) and bool(output.get("error"))

    def _unchecked(self, call_id: str, call: dict) -> bool:
        """Whether Cursor changed or ran something the hook never asked about."""
        if call_id in self.passed or self.failed(call):
            return False
        output = call.get("rawOutput")
        if call.get("kind") == "execute":
            ran = isinstance(output, dict) and "exitCode" in output
            return ran and command_of(call.get("rawInput")) not in self.asked
        changes = [item for item in call.get("content") or [] if isinstance(item, dict) and item.get("type") == "diff"]
        return call.get("kind") in ("edit", "delete") and bool(changes)

    async def update(self, params: dict):
        update = params.get("update") if isinstance(params.get("update"), dict) else {}
        content = update.get("content")
        if update.get("sessionUpdate") == "agent_message_chunk" and isinstance(content, dict):
            if UPGRADE.match(str(content.get("text") or "")):
                self.upgrade = True
                return
        if update.get("sessionUpdate") == "tool_call_update" and update.get("status") == "completed":
            call_id = str(update.get("toolCallId") or "")
            call = {**self.calls.get(call_id, {}), **update}
            self._claim_command(call_id, call)
            if self._unchecked(call_id, call):
                raise fault("BACKEND_UNAVAILABLE", "This version of Cursor runs steps without asking Shinsekai first")
        async for event in super().update(params):
            yield event

    async def settle_all(self) -> None:
        for _, gate_id in self.commands:
            await self.gate.settle(gate_id, is_error=True)
        self.commands.clear()
        await super().settle_all()

    # ----- Cursor's own requests -----------------------------------------------------

    def handlers(self) -> dict:
        return {
            **super().handlers(),
            "cursor/update_todos": self.update_todos,
            "cursor/ask_question": self.ask_question,
        }

    async def update_todos(self, params: dict) -> dict:
        if not params.get("merge"):
            self.todos.clear()
        for todo in params.get("todos") or []:
            if isinstance(todo, dict):
                self.todos[str(todo.get("id"))] = (str(todo.get("content") or ""), str(todo.get("status") or ""))
        await self.gate.plan(self.todos.values())
        return {}

    async def ask_question(self, params: dict) -> dict:
        """Cursor's questions, each on its own card; without an answer they count as skipped."""
        answers = []
        for item in params.get("questions") or []:
            if not isinstance(item, dict):
                continue
            options = {
                " ".join(str(option.get("label") or "").split()): option.get("id")
                for option in item.get("options") or []
                if isinstance(option, dict)
            }
            multi = item.get("allowMultiple") is True
            labels_only = [{"label": label} for label in options]
            card = {"question": item.get("prompt"), "options": labels_only, "multiSelect": multi}
            for _, request, labels, _ in question_cards({"questions": [card]}):
                try:
                    reply = chosen(labels, (await self.gate.host.request_input(request)).value, multi) or ""
                except AgentRequestError:
                    return {"outcome": {"outcome": "skipped", "reason": "The user did not answer"}}
                wanted = reply.split(", ") if multi else [reply]
                picked = [identity for label, identity in options.items() if label in wanted]
                answers.append({"questionId": item.get("id"), "selectedOptionIds": picked})
        if not answers:
            return {"outcome": {"outcome": "skipped", "reason": "There was nothing to answer"}}
        return {"outcome": {"outcome": "answered", "answers": answers}}


__all__ = ["CursorTools"]
