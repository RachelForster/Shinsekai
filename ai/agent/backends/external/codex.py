"""Codex (OpenAI's ``codex`` CLI) as a task executor, through ``codex app-server``.

The app server speaks JSON-RPC over stdio without the ``jsonrpc`` field. A session
keeps one Codex thread (resumed for follow-up tasks); each attempt is one turn.

Codex asks before every command that is not plainly read-only and before every
file change (``untrusted``), and every such question goes through the host gate,
which applies the user's permission level. What the gate allows runs without
Codex's own sandbox, as Pi's tools do. Everything else comes from the user's own
Codex setup: sign-in, model, plugins, MCP servers, skills and AGENTS.md. When that
setup wants an MCP tool call or extra access confirmed, ``gate.confirm`` asks the
user's permission level; MCP forms and Codex's questions go to the user.
"""

from __future__ import annotations

import asyncio
import sys
import uuid
from pathlib import Path

from ai.agent.backends.external.codex_items import (
    TurnUsage,
    change_calls,
    chosen,
    error_code,
    form_fields,
    form_value,
    in_folder,
    is_tool_approval,
    item_failed,
    item_tool,
    legacy_changes,
    legacy_command,
    option_id,
    permission_target,
    plan_steps,
    provider_limit,
    shell_call,
    tool_approval_step,
)
from ai.agent.backends.external.form_choices import numbered
from ai.agent.backends.external.gate import UNAVAILABLE
from ai.agent.backends.external.process import AgentProcess, child_environment
from ai.agent.backends.external.rpc import JsonRpcChannel, RpcError
from ai.agent.backends.external.session import task_prompt
from ai.agent.backends.external.model_options import codex_defaults
from core.agent.executor_quota import quota_fault
from core.agent.ipc import fault
from sdk.agent import AgentInputOption, AgentInputRequest, AgentRequestError
from sdk.logging.redaction import redact_text

CLIENT_INFO = {"name": "shinsekai", "title": "Shinsekai", "version": "1"}
AGENT = "Codex"
# Old-style approvals answer with review decisions.
LEGACY = {"accept": "approved", "decline": {"denied": {"rejection": "The user did not allow this step"}}}
APPROVAL_POLICY = "untrusted"
"""Ask before anything but Codex's known read-only commands, and before every patch."""
SANDBOX = "danger-full-access"
"""Allowed work runs as checked, like Pi's; a sandbox would fail it and ask again."""
QUIET = ("item/commandExecution/outputDelta", "item/fileChange/outputDelta", "command/exec/outputDelta")
SIGN_IN = "Codex needs you to sign in on this computer"
STARTUP_TIMEOUT = 60.0
THREAD_TIMEOUT = 120.0
_STATUS = {"completed": "succeeded", "interrupted": "cancelled"}


def thread_settings(session) -> dict:
    """``thread/start`` and ``thread/resume`` parameters: approvals come to the gate."""
    return {
        "cwd": str(session.workspace),
        "approvalPolicy": APPROVAL_POLICY,
        "approvalsReviewer": "user",
        "sandbox": SANDBOX,
        "developerInstructions": session.policy,
    }


class CodexAdapter:
    def __init__(self) -> None:
        self.process: AgentProcess | None = None
        self.rpc: JsonRpcChannel | None = None
        self.thread_id: str | None = None
        self.turn_id: str | None = None
        self.items: dict[str, dict] = {}
        self.calls: dict[str, list[str]] = {}
        """Gate calls allowed for an item and not settled yet: item id -> call ids."""
        self.uses: dict[str, int] = {}
        self.streamed: set[str] = set()
        self.usage = TurnUsage()
        self.last_error: dict | None = None
        self.finished: tuple[str, object, str] | None = None
        """Status, error and Codex's own turn status once the turn ended."""
        self.closed = False

    def command_for(self, session) -> list[str]:
        executable = Path(session.executable)
        if executable.suffix.lower() == ".py":  # A stand-in server, as the tests use.
            return [sys.executable, str(executable), "app-server"]
        return [str(executable), "app-server"]

    # ----- one attempt -------------------------------------------------------

    async def run(self, session, task, host, events, gate):
        prompt = task_prompt(task)
        self.process = AgentProcess(self.command_for(session), cwd=session.workspace, env=child_environment())
        await self.process.start()
        rpc = self.rpc = JsonRpcChannel(self.process, version_field=False)
        rpc.start()
        await self._open_thread(session)
        yield events.runtime("startup", "starting", "succeeded")
        session.state["threadId"] = self.thread_id
        session.marker["hasRun"] = True
        session.save()
        reply = await self._call(
            "turn/start",
            {"threadId": self.thread_id, "input": [{"type": "text", "text": prompt, "text_elements": []}],
             **({"model": session.config.executor_model} if session.config.executor_model else {}),
             **({"effort": session.config.reasoning_effort} if session.config.reasoning_effort else {})},
            timeout=STARTUP_TIMEOUT,
        )
        self._take_turn(reply.get("turn") if isinstance(reply, dict) else None)
        while self.finished is None:
            message = await rpc.next()
            if message is None:
                raise fault("WORKER_LOST", "Codex stopped before the task finished")
            if "id" in message:
                await self._answer(message, session, host, gate)
                continue
            params = message.get("params") if isinstance(message.get("params"), dict) else {}
            async for event in self._notice(str(message.get("method") or ""), params, session, events, gate):
                yield event
        for event in events.finish():
            yield event
        status, error, stop_reason = self.finished
        yield events.event("task.completed", events.completion(status, error=error, stop_reason=stop_reason))

    async def _call(self, method: str, params: dict, *, timeout: float) -> object:
        try:
            return await self.rpc.request(method, params, timeout=timeout)
        except asyncio.TimeoutError as exc:
            raise fault("BACKEND_UNAVAILABLE", f"Codex did not answer {method} in time") from exc
        except RpcError as exc:
            if error_code(None, exc.message) == "AUTH_REQUIRED":
                raise fault("AUTH_REQUIRED", SIGN_IN) from exc
            if exc.quota_refused():
                raise quota_fault("Codex reported a billing or quota limit") from exc
            raise fault("BACKEND_UNAVAILABLE", f"Codex refused {method}: {redact_text(exc.message)[:300]}") from exc

    async def _open_thread(self, session) -> None:
        try:
            await self._call(
                "initialize",
                {"clientInfo": CLIENT_INFO, "capabilities": {"optOutNotificationMethods": list(QUIET)}},
                timeout=STARTUP_TIMEOUT,
            )
            await self.rpc.notify("initialized")
            account = await self._call("account/read", {"refreshToken": False}, timeout=STARTUP_TIMEOUT)
            if isinstance(account, dict) and account.get("requiresOpenaiAuth") and not account.get("account"):
                raise fault("AUTH_REQUIRED", SIGN_IN)
            settings = thread_settings(session)
            settings.update(await codex_defaults(self._call, session.config))
            reply = None
            saved = session.state.get("threadId")
            if session.has_run and (not isinstance(saved, str) or not saved.strip()):
                raise fault("SESSION_RESUME_UNAVAILABLE", "Codex has no saved thread id")
            if saved:
                try:
                    reply = await self.rpc.request(
                        "thread/resume", {"threadId": saved, "excludeTurns": True, **settings}, timeout=THREAD_TIMEOUT
                    )
                except RpcError as exc:
                    if error_code(None, exc.message) == "AUTH_REQUIRED":
                        raise fault("AUTH_REQUIRED", SIGN_IN) from exc
                    if session.has_run:
                        raise fault("SESSION_RESUME_UNAVAILABLE", "Codex no longer has this conversation") from exc
                except asyncio.TimeoutError as exc:
                    raise fault("BACKEND_UNAVAILABLE", "Codex did not answer thread/resume in time") from exc
            if reply is None:
                if session.has_run:
                    raise fault("SESSION_RESUME_UNAVAILABLE", "Codex did not resume the saved thread")
                reply = await self._call("thread/start", settings, timeout=THREAD_TIMEOUT)
        except AgentRequestError as exc:
            if exc.error.code != "WORKER_LOST":
                raise
            said = redact_text(self.process.last_error_lines(1))[:300]
            raise fault("BACKEND_UNAVAILABLE", "Codex stopped while starting" + (f": {said}" if said else "")) from exc
        thread = reply.get("thread") if isinstance(reply, dict) else None
        if session.has_run and (not isinstance(thread, dict) or thread.get("id") != saved):
            raise fault("SESSION_RESUME_UNAVAILABLE", "Codex opened a different conversation")
        if not isinstance(thread, dict) or not thread.get("id"):
            raise fault("PROTOCOL_MISMATCH", "Codex did not open a conversation")
        if (reply.get("approvalPolicy"), reply.get("approvalsReviewer")) != (APPROVAL_POLICY, "user"):
            raise fault("PROTOCOL_MISMATCH", "Codex did not take the approval settings")
        self.thread_id = str(thread["id"])

    # ----- what Codex reports ------------------------------------------------

    def _take_turn(self, turn: object) -> None:
        if self.turn_id is None and isinstance(turn, dict) and turn.get("id"):
            self.turn_id = str(turn["id"])

    async def _notice(self, method: str, params: dict, session, events, gate):
        if params.get("threadId") not in (None, self.thread_id):
            return
        if method == "turn/started":
            self._take_turn(params.get("turn"))
        elif method == "item/started":
            item = params.get("item")
            if not isinstance(item, dict) or not item.get("id"):
                return
            self.items[str(item["id"])] = item
            if item.get("type") == "agentMessage" and events.phase == "responding":
                for event in events.begin_message():
                    yield event
            shown = item_tool(item, session.workspace)
            if shown is not None:
                for event in events.tool_started(str(item["id"]), *shown):
                    yield event
        elif method == "item/completed":
            item = params.get("item")
            if not isinstance(item, dict) or not item.get("id"):
                return
            item_id = str(item["id"])
            self.items.pop(item_id, None)
            if item.get("type") == "agentMessage":
                text = item.get("text") if isinstance(item.get("text"), str) and item.get("text") else None
                if text and item_id not in self.streamed:
                    for event in events.say(text):
                        yield event
                for event in events.end_message(text):
                    yield event
            elif item_tool(item) is not None:
                failed = item_failed(item)
                for call_id in self.calls.pop(item_id, []):
                    await gate.settle(call_id, is_error=failed)
                for event in events.tool_finished(item_id, failed=failed, report_operation=True):
                    yield event
        elif method == "item/agentMessage/delta":
            self.streamed.add(str(params.get("itemId")))
            for event in events.say(str(params.get("delta") or "")):
                yield event
        elif method == "item/reasoning/summaryTextDelta":
            for event in events.think(str(params.get("delta") or "")):
                yield event
        elif method == "item/reasoning/summaryPartAdded" and params.get("summaryIndex"):
            for event in events.think("\n\n"):
                yield event
        elif method == "item/fileChange/patchUpdated":
            item = self.items.get(str(params.get("itemId")))
            if item is not None and isinstance(params.get("changes"), list):
                item["changes"] = params["changes"]
        elif method == "turn/plan/updated":
            await gate.plan(plan_steps(params))
        elif method == "thread/tokenUsage/updated":
            if self.turn_id is None or params.get("turnId") != self.turn_id:
                return
            counted = self.usage.update(params.get("tokenUsage") or {})
            if counted is not None:
                yield events.set_usage(*counted)
        elif method == "error":
            if not params.get("willRetry") and isinstance(params.get("error"), dict):
                self.last_error = params["error"]
        elif method == "turn/completed":
            turn = params.get("turn") if isinstance(params.get("turn"), dict) else {}
            if self.turn_id is not None and turn.get("id") != self.turn_id:
                return
            self.finished = self._outcome(turn)

    def _outcome(self, turn: dict) -> tuple[str, object, str]:
        native = str(turn.get("status") or "")
        status = _STATUS.get(native, "failed")
        error = turn.get("error") if isinstance(turn.get("error"), dict) else self.last_error
        if status != "failed" or not error:
            return status, None, native
        code = error_code(error)
        if code == "AUTH_REQUIRED":
            return status, fault(code, SIGN_IN).error, native
        if provider_limit(error):
            return status, quota_fault("Codex reported a billing or quota limit").error, native
        said = redact_text(str(error.get("message") or "").strip())[:300]
        return status, fault(code, "Codex could not finish the task" + (f": {said}" if said else "")).error, native

    # ----- what Codex asks ---------------------------------------------------

    async def _answer(self, message: dict, session, host, gate) -> None:
        method, request_id = message.get("method"), message.get("id")
        params = message.get("params") if isinstance(message.get("params"), dict) else {}
        if method == "item/commandExecution/requestApproval":
            result = {"decision": await self._approve_command(params, session, gate)}
        elif method == "item/fileChange/requestApproval":
            item_id = str(params.get("itemId") or "")
            changes = (self.items.get(item_id) or {}).get("changes")
            result = {"decision": await self._approve_files(item_id, changes, gate)}
        elif method == "item/tool/requestUserInput":
            result = {"answers": await self._ask_user(params, host)}
        elif method == "item/permissions/requestApproval":
            granted = self._granted(params)
            allowed = await gate.confirm(AGENT, "permissions", permission_target(granted))
            result = {"permissions": granted if allowed else {}, "scope": "turn"}
        elif method == "mcpServer/elicitation/request" and is_tool_approval(params):
            allowed = await gate.confirm(AGENT, *tool_approval_step(params, self.items))
            result = {"action": "accept" if allowed else "decline"}
        elif method == "mcpServer/elicitation/request":
            result = await self._elicit(params, host)
        elif method == "item/tool/call":  # Only tools this client offers come here, and it offers none.
            result = {"success": False, "errorMessage": UNAVAILABLE}
        elif method == "execCommandApproval":
            result = {"decision": LEGACY[await self._approve_command(legacy_command(params), session, gate)]}
        elif method == "applyPatchApproval":
            decision = await self._approve_files(str(params.get("callId") or ""), legacy_changes(params), gate)
            result = {"decision": LEGACY[decision]}
        else:  # Sign-in tokens and attestation are not the user's to answer here.
            await self.rpc.respond_error(request_id, -32601, "Not supported by this client")
            return
        await self.rpc.respond(request_id, result)

    def _call_id(self, item_id: str, gate) -> str:
        """The item id for the first gate call of an item, then numbered ones."""
        if not item_id:
            return gate.call_id()
        count = self.uses.get(item_id, 0)
        self.uses[item_id] = count + 1
        return gate.call_id(item_id if count == 0 else f"{item_id}#{count}")

    async def _approve_command(self, params: dict, session, gate) -> str:
        command, network = params.get("command"), params.get("networkApprovalContext")
        if isinstance(network, dict):  # A host the command wants to reach.
            target = f"{network.get('host')} ({network.get('protocol')})"
            return "accept" if await gate.confirm(AGENT, "network", target) else "decline"
        if params.get("kind") == "humanCommand" and isinstance(command, str):  # A checkpoint; nothing runs.
            return "accept" if await gate.confirm(AGENT, "command", command) else "decline"
        # Typing into a running program cannot be shown as a step of its own.
        if params.get("kind") == "writeStdin" or not isinstance(command, str):
            return "decline"
        tool, script = shell_call(command)
        script = in_folder(tool, script, params.get("cwd"), session.workspace)
        item_id = str(params.get("itemId") or "")
        call_id = self._call_id(item_id, gate)
        verdict = await gate.check(call_id, tool, {"command": script}, operation_id=item_id)
        if not verdict.allow:
            return "decline"
        self.calls.setdefault(item_id, []).append(call_id)
        return "accept"

    async def _approve_files(self, item_id: str, changes: object, gate) -> str:
        """Each changed file through the gate; the patch runs only if every part may run."""
        calls = [change_calls(change) for change in changes or [] if isinstance(change, dict)]
        if not calls or None in calls:
            return "decline"
        checks = [(self._call_id(item_id, gate), tool, args) for parts in calls for tool, args in parts]
        allowed, refused = await gate.check_batch(item_id, checks)
        if refused or not allowed:
            return "decline"
        self.calls.setdefault(item_id, []).extend(call_id for call_id, *_ in allowed)
        return "accept"

    @staticmethod
    def _granted(params: dict) -> dict:
        """What Codex asked for, for this turn only."""
        asked = params.get("permissions") if isinstance(params.get("permissions"), dict) else {}
        return {key: asked[key] for key in ("fileSystem", "network") if asked.get(key) is not None}

    @staticmethod
    async def _question(host, text: str, labels: list[str]) -> object:
        """The user's reply on the task card: an option's value (``"o1"``...) or typed text."""
        options = tuple(
            AgentInputOption(value=option_id(index), label=str(label).strip() or "-")
            for index, label in enumerate(labels)
        )
        request = AgentInputRequest(
            input_request_id="codex-" + uuid.uuid4().hex,
            kind="question",
            question=text.strip() or "Codex asks a question",
            options=options,
        )
        return (await host.request_input(request)).value

    async def _ask_user(self, params: dict, host) -> dict:
        answers = {}
        for question in params.get("questions") or []:
            if not isinstance(question, dict) or not question.get("id"):
                continue
            # Options are buttons only, even when Codex would also take other text.
            options = [option for option in question.get("options") or [] if isinstance(option, dict)]
            labels = [str(option.get("label")) for option in options]
            lines = [str(question.get(key)) for key in ("header", "question") if question.get(key)]
            lines += [f"{item.get('label')}: {item['description']}" for item in options if item.get("description")]
            try:
                value = await self._question(host, "\n".join(lines), labels)
            except AgentRequestError:
                value = None
            index = chosen(value, len(labels))
            reply = [labels[index]] if index is not None else [] if value in (None, "") else [str(value)]
            answers[str(question["id"])] = {"answers": reply}
        return answers

    async def _elicit(self, params: dict, host) -> dict:
        """An MCP form or link, filled in by the user; a form with nothing to fill in is a yes or no."""
        intro = "\n".join(str(params.get(key)) for key in ("serverName", "message", "url") if params.get(key))
        fields = [] if params.get("mode") == "url" else form_fields(params.get("requestedSchema"))
        try:
            if params.get("mode") == "url":
                reply = await self._question(host, intro, ["Accept", "Decline"])
                return {"action": "accept" if chosen(reply, 2) == 0 else "decline"}
            if not fields:
                # Only explicitly tagged MCP tool approvals belong to the gate.
                request = AgentInputRequest(
                    input_request_id="codex-" + uuid.uuid4().hex,
                    kind="confirmation",
                    question=intro.strip() or "Codex requests confirmation",
                )
                reply = (await host.request_input(request)).value
                if reply is not True:
                    return {"action": "decline"}
                return {"action": "accept", "content": {}}
            content = {}
            for index, field in enumerate(fields):
                text = intro + "\n" + field["text"] if index == 0 else field["text"]
                labels = [label for _, label in field["choices"]]
                if field["multi"] and labels:  # No multi-select on the card: the user types the choices.
                    reply = await self._question(host, numbered(text, labels), [])
                else:
                    reply = await self._question(host, text, labels)
                value = form_value(field, reply)
                if value is None and field["required"]:
                    return {"action": "decline"}
                if value is not None:
                    content[field["key"]] = value
        except AgentRequestError:
            return {"action": "decline"}
        return {"action": "accept", "content": content}

    # ----- stopping ----------------------------------------------------------

    async def cancel(self) -> None:
        rpc, thread_id, turn_id = self.rpc, self.thread_id, self.turn_id
        if rpc is not None and thread_id and turn_id and not rpc.ended and not self.closed:
            try:
                await rpc.request("turn/interrupt", {"threadId": thread_id, "turnId": turn_id}, timeout=2)
            except (AgentRequestError, RpcError, asyncio.TimeoutError):
                pass
        await self.close()

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        if self.rpc is not None:
            await self.rpc.close()
        if self.process is not None:
            await self.process.stop()


__all__ = ["CodexAdapter", "thread_settings"]
