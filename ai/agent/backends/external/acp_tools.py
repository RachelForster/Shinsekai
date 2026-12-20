"""An ACP program's tool traffic, put through Shinsekai's gate.

A ``session/request_permission`` for a command, an edit, a read, a delete or a
move becomes gate checks; any other step the program's settings want confirmed
(searches, fetches, MCP tools...) goes to ``gate.confirm``. Either way the user's
permission level decides, and the answer is a once-only option. Named choices and
``elicitation/create`` questions go to the user (``acp_questions``).
``fs/read_text_file`` and ``fs/write_text_file`` are checked and carried out here.
``session/update`` tool calls and plans become activities and the step list.

A program that names its steps differently overrides ``planned``, ``described``,
``allowed_already`` or ``todo_steps``.
"""

from __future__ import annotations

import os
import tempfile
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path

from ai.agent.backends.external.acp_calls import GATED_KINDS, describe, gate_calls, pick_option, step_label
from ai.agent.backends.external.acp_questions import answer_form, choose_option, has_named_choices
from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from core.agent.permissions.edit_preview import expected_after_edit, expected_after_write
from core.agent.permissions.file_identity import read_bytes
from sdk.agent import AgentNativeToolVerdict
from sdk.host.file_io import durable_mkdir, durable_rename

FILE_LIMIT = 16 * 1024 * 1024
DENIED = -32001
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
METHOD_NOT_FOUND = -32601


class Refused(Exception):
    """A request from the agent that is answered with a JSON-RPC error."""

    def __init__(self, message: str, code: int = DENIED) -> None:
        super().__init__(message)
        self.code, self.message = code, message


@dataclass
class Approval:
    """A write the user allowed through a permission request, not carried out yet."""

    gate_id: str
    tool_call_id: str
    target: str
    digest: str | None


def write_text(target: str, content: str) -> None:
    """Replace ``target`` with ``content`` (UTF-8) in one step."""
    destination = Path(target)
    durable_mkdir(destination.parent)
    handle, temporary = tempfile.mkstemp(prefix=".shinsekai-", suffix=".tmp", dir=destination.parent)
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(content.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        durable_rename(Path(temporary), destination, replace=True)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def _rejected(options: object) -> dict:
    reject = pick_option(options, "reject_once")
    if reject is None:
        return {"outcome": {"outcome": "cancelled"}}
    return {"outcome": {"outcome": "selected", "optionId": reject}}


# ----- one session's tool traffic ------------------------------------------------


class AcpTools:
    def __init__(
        self, channel, gate: GateBridge, events: ExternalEvents, workspace: Path, session_id: str, agent: str
    ) -> None:
        self.channel = channel
        self.gate = gate
        self.events = events
        self.workspace = workspace
        self.session_id = session_id
        self.agent = agent
        """The program's name, for the user's confirmation cards."""
        self.calls: dict[str, dict] = {}
        """What the agent said about each tool call so far, merged."""
        self.started: set[str] = set()
        self.open: dict[str, list[str]] = {}
        """Agent tool call id -> gate call ids allowed for it and not settled yet."""
        self.approved: dict[str, Approval] = {}

    # ----- what a program may name its own way -----------------------------------

    def planned(self, call: dict) -> list[tuple[str, dict]] | None:
        """The gate checks for a call: ``[]`` when they cannot be told, ``None`` for an ungated step."""
        if call.get("kind") not in GATED_KINDS:
            return None
        return gate_calls(call, self.workspace) or []

    def described(self, call: dict) -> tuple[str, str]:
        """Activity name and target for the work window."""
        return describe(call)

    def labelled(self, call: dict) -> str:
        """What the user's confirmation card calls an ungated step."""
        return step_label(call)

    def ready(self, call: dict) -> bool:
        """Whether the call says enough to be shown in the work window."""
        return True

    def allowed_already(self, call_id: str, call: dict) -> bool:
        """A step that needs no check of its own here."""
        return False

    def todo_steps(self, call: dict) -> list[tuple[str, str]] | None:
        """The program's to-do list, when this call carries one."""
        return None

    def failed(self, call: dict) -> bool:
        return call.get("status") == "failed"

    async def mode_changed(self, mode: str) -> None:
        """The program switched its own permission mode."""

    def handlers(self) -> dict:
        """Who answers each request of the program."""
        return {
            "session/request_permission": self.permission,
            "fs/read_text_file": self.read_text_file,
            "fs/write_text_file": self.write_text_file,
            "elicitation/create": self.elicit,
        }

    # ----- dispatch ------------------------------------------------------------

    async def handle(self, message: dict) -> AsyncIterator:
        """Answer one message from the agent, yielding the events it causes."""
        method, params = message.get("method"), message.get("params")
        params = params if isinstance(params, dict) else {}
        if "id" not in message:
            if method == "session/update":
                async for event in self.update(params):
                    yield event
            return
        handler = self.handlers().get(method)
        if handler is None:
            await self.channel.respond_error(message["id"], METHOD_NOT_FOUND, f"Method not found: {method}")
            return
        if method == "session/request_permission" and isinstance(params.get("toolCall"), dict):
            # Show the step while the user is asked about it.
            for event in self._start(*self._merge(params["toolCall"])):
                yield event
        try:
            result = await handler(params)
        except Refused as refused:
            await self.channel.respond_error(message["id"], refused.code, refused.message)
            return
        await self.channel.respond(message["id"], result)

    # ----- session/update ------------------------------------------------------

    async def update(self, params: dict) -> AsyncIterator:
        update = params.get("update")
        if not isinstance(update, dict):
            return
        kind = update.get("sessionUpdate")
        content = update.get("content")
        text = content.get("text") if isinstance(content, dict) and content.get("type") == "text" else None
        if kind == "agent_message_chunk" and isinstance(text, str):
            for event in self.events.say(text):
                yield event
        elif kind == "agent_thought_chunk" and isinstance(text, str):
            for event in self.events.think(text):
                yield event
        elif kind in ("tool_call", "tool_call_update"):
            call_id, call = self._merge(update)
            for event in self._start(call_id, call):
                yield event
            steps = self.todo_steps(call)
            if steps:
                await self.gate.plan(steps)
            if call.get("status") in ("completed", "failed"):
                failed = self.failed(call)
                for event in self.events.tool_finished(call_id, failed=failed):
                    yield event
                await self._settle(call_id, failed=failed)
        elif kind == "plan":
            entries = update.get("entries") if isinstance(update.get("entries"), list) else []
            await self.gate.plan(
                (entry.get("content"), entry.get("status")) for entry in entries if isinstance(entry, dict)
            )
        elif kind == "current_mode_update" and isinstance(update.get("currentModeId"), str):
            await self.mode_changed(update["currentModeId"])

    def _merge(self, update: dict) -> tuple[str, dict]:
        call_id = str(update.get("toolCallId") or "")
        call = self.calls.setdefault(call_id, {})
        call.update({key: value for key, value in update.items() if value is not None})
        return call_id, call

    def _start(self, call_id: str, call: dict) -> list:
        if call_id in self.started or not self.ready(call):
            return []
        self.started.add(call_id)
        name, target = self.described(call)
        return list(self.events.tool_started(call_id, name, target))

    async def _settle(self, call_id: str, *, failed: bool) -> None:
        for gate_id in self.open.pop(call_id, []):
            await self.gate.settle(gate_id, is_error=failed)
        for key in [key for key, item in self.approved.items() if item.tool_call_id == call_id]:
            del self.approved[key]

    async def settle_all(self) -> None:
        """Approvals whose outcome the agent never reported: the host checks the files."""
        for call_id in list(self.open):
            await self._settle(call_id, failed=True)

    # ----- permission requests ---------------------------------------------------

    def _gate_id(self, call_id: str) -> str:
        return GateBridge.call_id(f"{call_id[:120]}-{uuid.uuid4().hex[:8]}" if call_id else None)

    def _target(self, verdict: AgentNativeToolVerdict, raw: object) -> str:
        pinned = (verdict.arguments or {}).get("path")
        path = Path(str(pinned if isinstance(pinned, str) and pinned else raw))
        return os.path.realpath(path if path.is_absolute() else self.workspace / path)

    async def permission(self, params: dict) -> dict:
        tool = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
        call_id = str(tool.get("toolCallId") or "")
        call = {**self.calls.get(call_id, {}), **{key: value for key, value in tool.items() if value is not None}}
        options = params.get("options")
        if has_named_choices(options):
            # Not a plain allow/reject: the user picks one of the program's choices.
            return await choose_option(params, self.gate.host, self.agent) or _rejected(options)
        planned = None if (free := self.allowed_already(call_id, call)) else self.planned(call)
        if planned is None:
            # A step the program's own settings want confirmed (search, fetch, MCP tool...).
            allowed_step = free or await self.gate.confirm(self.agent, self.labelled(call), self.described(call)[1])
            choice = pick_option(options, "allow_once") if allowed_step else None
            if choice is not None:
                return {"outcome": {"outcome": "selected", "optionId": choice}}
            return _rejected(options)
        allowed: list[tuple[str, str, dict, AgentNativeToolVerdict]] = []
        for tool_name, arguments in planned:
            gate_id = self._gate_id(call_id)
            verdict = await self.gate.check(gate_id, tool_name, arguments)
            if not verdict.allow:
                break
            allowed.append((gate_id, tool_name, arguments, verdict))
        choice = pick_option(options, "allow_once") if planned and len(allowed) == len(planned) else None
        if choice is None:
            for gate_id, *_ in allowed:
                await self.gate.settle(gate_id, is_error=True)  # Allowed, but the call is refused.
            return _rejected(options)
        for gate_id, tool_name, arguments, verdict in allowed:
            self.open.setdefault(call_id, []).append(gate_id)
            if tool_name in ("write", "edit"):
                target = self._target(verdict, arguments["path"])
                if tool_name == "write":
                    digest = expected_after_write(arguments["content"])
                else:
                    digest = expected_after_edit(read_bytes(target, FILE_LIMIT), arguments["edits"])
                self.approved[os.path.normcase(target)] = Approval(gate_id, call_id, target, digest)
        return {"outcome": {"outcome": "selected", "optionId": choice}}

    async def elicit(self, params: dict) -> dict:
        """A question or form from the program, answered by the user."""
        return await answer_form(params, self.gate.host, self.agent)

    # ----- fs requests -------------------------------------------------------------

    async def read_text_file(self, params: dict) -> dict:
        raw = params.get("path")
        if not isinstance(raw, str) or not raw:
            raise Refused("A file path is required", INVALID_PARAMS)
        gate_id = GateBridge.call_id()
        verdict = await self.gate.check(gate_id, "read", {"path": raw})
        if not verdict.allow:
            raise Refused(f"Shinsekai did not allow reading this file: {verdict.reason or 'not allowed'}")
        body = read_bytes(self._target(verdict, raw), FILE_LIMIT)
        await self.gate.settle(gate_id, is_error=body is None)
        if body is None:
            raise Refused("The file could not be read or is too large", INTERNAL_ERROR)
        text = body.decode("utf-8", "replace")
        line, limit = params.get("line"), params.get("limit")
        if isinstance(line, int) or isinstance(limit, int):
            lines = text.splitlines(keepends=True)
            start = max(line - 1, 0) if isinstance(line, int) else 0
            end = start + max(limit, 0) if isinstance(limit, int) else None
            text = "".join(lines[start:end])
        return {"content": text}

    async def write_text_file(self, params: dict) -> dict:
        raw, content = params.get("path"), params.get("content")
        if not isinstance(raw, str) or not raw or not isinstance(content, str):
            raise Refused("A file path and text content are required", INVALID_PARAMS)
        path = Path(raw)
        key = os.path.normcase(os.path.realpath(path if path.is_absolute() else self.workspace / path))
        approval = self.approved.get(key)
        if approval is not None and approval.digest is not None and approval.digest == expected_after_write(content):
            # The user just allowed exactly this change through the permission request.
            del self.approved[key]
            gate_id, target = approval.gate_id, approval.target
            calls = self.open.get(approval.tool_call_id, [])
            if gate_id in calls:
                calls.remove(gate_id)
        else:
            gate_id = GateBridge.call_id()
            verdict = await self.gate.check(gate_id, "write", {"path": raw, "content": content})
            if not verdict.allow:
                raise Refused(f"Shinsekai did not allow writing this file: {verdict.reason or 'not allowed'}")
            target = self._target(verdict, raw)
        try:
            write_text(target, content)
        except OSError as exc:
            await self.gate.settle(gate_id, is_error=True)
            raise Refused("The file could not be written", INTERNAL_ERROR) from exc
        await self.gate.settle(gate_id)
        return {}


__all__ = ["AcpTools", "Approval", "Refused", "write_text"]
