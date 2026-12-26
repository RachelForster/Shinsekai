"""Claude Code (the ``claude`` program) as a task executor, over its stream-json control protocol.

The program runs headless (``-p``) and speaks the protocol the Claude Agent SDK
uses: one JSON object per line each way. It loads the user's own setup
(settings, hooks, plugins, skills, CLAUDE.md, MCP servers). A ``PreToolUse`` hook
registered in ``initialize`` sends every tool call here before it runs: file and
command tools get the host gate's answer (``claude_code_tools`` maps the call),
the user's permission level included; other tools get no answer from the hook,
so Claude Code's own rules decide; a step they want confirmed (``can_use_tool``),
leaving plan mode included, goes to the user's permission level
(``gate.confirm``). Questions Claude Code asks (``AskUserQuestion``) are put to
the user on the task card. Claude Code's conversation id is kept in the
session, so a follow-up task resumes that conversation.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
import re
import uuid
from collections.abc import Iterator
from pathlib import Path

from ai.agent.backends.external.claude_code_tools import (
    ASK_TOOL,
    EXIT_PLAN_TOOL,
    AgentPlan,
    activity,
    chosen,
    gate_call,
    plan_title,
    question_cards,
    updated_input,
)
from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.claude_usage import task_cost
from ai.agent.backends.external.gate import GateBridge
from ai.agent.backends.external.process import AgentProcess, child_environment
from ai.agent.backends.external.session import ExternalSession, task_prompt
from ai.agent.backends.external.model_options import cli_args, verify_claude
from core.agent.executor_quota import payment_refused, quota_fault
from core.agent.ipc import fault
from sdk.agent import AgentBackendEvent, AgentRequestError
from sdk.logging.redaction import redact_text

HOOK_ID = "shinsekai-gate"
HOOK_TIMEOUT_S = 3600
"""A check may wait for the user's answer; the worker waits an hour for a host call."""
START_TIMEOUT_S = 60
STATE_KEY = "claudeSessionId"
POLICY_FILE = "claude-code-policy.md"
"""The task policy, passed as a file: a command line is too short and ``claude.cmd`` mangles lines."""
AGENT_NAME = "Claude Code"
_NOT_CONFIRMED = "The user did not allow this step"
_NOT_ASKED = "The user could not be asked"
_UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_SIGN_IN_MARKERS = ("401", "login", "logged in", "authentication", "invalid api key", "oauth")
_SIGN_IN = "Claude Code needs you to sign in on this computer"
_INPUT_TOKENS = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
log = logging.getLogger(__name__)


class ClaudeCodeAdapter:
    """One attempt carried out by Claude Code; a new adapter is made for each attempt."""

    def __init__(self) -> None:
        self.process: AgentProcess | None = None
        self.host = None
        self.cancelled = False
        self.decisions: dict[str, tuple[bool | None, dict, str]] = {}
        """Call id -> (allow, input to run with, reason); ``None`` leaves it to Claude Code."""
        self.results: dict[str, bool] = {}
        """Call id -> failed, for tool results that came in."""
        self.shown: set[str] = set()
        self.plan = AgentPlan()
        self.streamed: set[str] = set()
        """Assistant message ids whose text came as partial deltas."""
        self.message_id: object = None
        self._ids = itertools.count(1)

    # ----- launch ------------------------------------------------------------

    def program(self, session: ExternalSession) -> list[str]:
        """The program to start; tests put a stand-in here."""
        return [str(session.executable)]

    def command(self, session: ExternalSession, policy_file: Path, conversation: str, resume: bool) -> list[str]:
        return [
            *self.program(session),
            *cli_args(session.config),
            "-p",
            "--output-format", "stream-json",
            "--input-format", "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--append-system-prompt-file", str(policy_file),
            # Prompts Claude Code's own rules raise come here (can_use_tool), not to a terminal.
            "--permission-mode", "default",
            "--permission-prompt-tool", "stdio",
            *(("--resume", conversation) if resume else ("--session-id", conversation)),
        ]

    def _request_id(self) -> str:
        return f"shinsekai-{next(self._ids)}"

    # ----- the attempt -------------------------------------------------------

    async def run(self, session: ExternalSession, task, host, events: ExternalEvents, gate: GateBridge):
        prompt = task_prompt(task)
        self.host = host
        saved = session.state.get(STATE_KEY)
        resume = isinstance(saved, str) and _UUID.fullmatch(saved) is not None
        if session.has_run and not resume:
            raise fault("SESSION_RESUME_UNAVAILABLE", "Claude Code has no usable conversation id")
        conversation = saved if resume else str(uuid.uuid4())
        policy_file = session.root / POLICY_FILE
        policy_file.write_text(session.policy, encoding="utf-8")
        process = self.process = AgentProcess(
            self.command(session, policy_file, conversation, resume),
            cwd=session.workspace,
            env=child_environment(),
        )
        await process.start()
        stream = process.messages().__aiter__()
        verify_claude(session.config, await self._start(process, stream))
        yield events.runtime("startup", "starting", "succeeded")
        session.marker["hasRun"] = True
        previous_cost = session.state.pop("cumulativeCostUSD", None) if resume else 0
        session.save()
        await process.send(
            {
                "type": "user",
                "message": {"role": "user", "content": prompt},
                "parent_tool_use_id": None,
                "session_id": conversation,
            }
        )
        while True:
            message = await _next(stream)
            if message is None:
                log.warning("Claude Code ended without a result: %s", redact_text(process.last_error_lines()))
                raise fault("WORKER_LOST", "Claude Code stopped before finishing the task")
            kind = message.get("type")
            if kind == "control_request":
                await self._answer(process, gate, message)
            elif kind == "system":
                self._remember(session, message)
            elif kind == "stream_event":
                for event in self._stream(events, message):
                    yield event
            elif kind == "assistant":
                for event in self._assistant(events, message):
                    yield event
            elif kind == "user":
                for event in await self._tool_results(events, gate, message):
                    yield event
            elif kind == "result":
                cost = task_cost(session, previous_cost, message.get("total_cost_usd"))
                for event in self._finish(events, message, cost):
                    yield event
                return

    async def _start(self, process: AgentProcess, stream) -> dict:
        """Register the gate hook; a program that cannot begin fails with a clear code."""
        request_id = self._request_id()
        matcher = {"matcher": None, "hookCallbackIds": [HOOK_ID], "timeout": HOOK_TIMEOUT_S, "onFailure": "block"}
        await process.send(
            {
                "type": "control_request",
                "request_id": request_id,
                "request": {"subtype": "initialize", "hooks": {"PreToolUse": [matcher]}},
            }
        )
        loop = asyncio.get_running_loop()
        deadline = loop.time() + START_TIMEOUT_S
        while True:
            try:
                message = await asyncio.wait_for(_next(stream), max(0.0, deadline - loop.time()))
            except asyncio.TimeoutError as exc:
                raise fault("BACKEND_UNAVAILABLE", "Claude Code did not start in time") from exc
            if message is None or message.get("type") == "result":
                raise await _startup_fault(process, message or {})
            if message.get("type") == "control_request":
                await _reply_error(process, message.get("request_id"), "The session is not ready")
                continue
            response = message.get("response") if message.get("type") == "control_response" else None
            if isinstance(response, dict) and response.get("request_id") == request_id:
                body = response.get("response") if isinstance(response.get("response"), dict) else {}
                if response.get("subtype") != "success" or body.get("hooks_applied") is False:
                    raise fault("BACKEND_UNAVAILABLE", "Claude Code did not accept the permission check")
                return body

    def _remember(self, session: ExternalSession, message: dict) -> None:
        """Keep the conversation id once Claude Code has taken the task."""
        conversation = message.get("session_id")
        if message.get("subtype") != "init" or not isinstance(conversation, str):
            return
        if session.state.get(STATE_KEY) and session.state[STATE_KEY] != conversation:
            raise fault("SESSION_RESUME_UNAVAILABLE", "Claude Code opened a different conversation")
        if _UUID.fullmatch(conversation) and session.state.get(STATE_KEY) != conversation:
            session.state[STATE_KEY] = conversation
            session.save()

    # ----- tool calls --------------------------------------------------------

    async def _answer(self, process: AgentProcess, gate: GateBridge, message: dict) -> None:
        if self.cancelled:
            return  # Its input is closing; the call is not run.
        request_id = message.get("request_id")
        request = message.get("request") if isinstance(message.get("request"), dict) else {}
        subtype = request.get("subtype")
        if subtype == "hook_callback" and request.get("callback_id") == HOOK_ID:
            hook = request.get("input") if isinstance(request.get("input"), dict) else {}
            if hook.get("hook_event_name", "PreToolUse") != "PreToolUse":
                await _reply(process, request_id, {})
                return
            native_id = hook.get("tool_use_id") or request.get("tool_use_id")
            allow, tool_input, reason = await self._decide(
                gate, native_id, hook.get("tool_name"), hook.get("tool_input")
            )
            if allow is None:
                await _reply(process, request_id, {})  # No opinion: Claude Code's own rules decide.
                return
            output = {"hookEventName": "PreToolUse", "permissionDecision": "allow" if allow else "deny"}
            if reason:
                output["permissionDecisionReason"] = reason
            if allow:
                output["updatedInput"] = tool_input
            await _reply(process, request_id, {"hookSpecificOutput": output})
        elif subtype == "can_use_tool":
            native_id = request.get("tool_use_id")
            allow, tool_input, reason = await self._decide(
                gate, native_id, request.get("tool_name"), request.get("input")
            )
            if allow is None:
                allow, reason = await self._confirm(gate, native_id, str(request.get("tool_name") or ""), tool_input)
            if allow:
                answer = {"behavior": "allow", "updatedInput": tool_input}
            else:
                answer = {"behavior": "deny", "message": reason, "interrupt": False}
            await _reply(process, request_id, answer)
        else:
            await _reply_error(process, request_id, "This request is not supported")

    async def _decide(self, gate: GateBridge, native_id, name, tool_input) -> tuple[bool | None, dict, str]:
        """The gate's answer for a file or command call, with the input it must run with.

        Claude Code's questions get the user's answers. Other calls get ``None``:
        Claude Code's own rules decide, and they run as asked.
        """
        call_id = gate.call_id(native_id)
        if call_id in self.decisions:
            return self.decisions[call_id]
        name = name if isinstance(name, str) else ""
        tool_input = tool_input if isinstance(tool_input, dict) else {}
        mapped = gate_call(name, tool_input)
        if mapped is not None:
            verdict = await gate.check(call_id, *mapped)
            if verdict.allow:
                decision = (True, updated_input(name, tool_input, verdict.arguments), "")
            else:
                decision = (False, tool_input, verdict.reason or "The tool call was not allowed")
        elif name == ASK_TOOL:
            decision = await self._ask_user(tool_input)
        else:
            steps = self.plan.before(call_id, name, tool_input)
            if steps is not None:
                await gate.plan(steps)
            decision = (None, tool_input, "")
        self.decisions[call_id] = decision
        return decision

    async def _confirm(self, gate: GateBridge, native_id, name: str, tool_input: dict) -> tuple[bool, str]:
        """A step Claude Code's own settings want confirmed, put to the user's permission level.

        Leaving plan mode is asked with the plan's first line; the agent's other
        bookkeeping (to-do list, tool lookup) is not asked about.
        """
        if name == EXIT_PLAN_TOOL:
            allow = await gate.confirm(AGENT_NAME, name, plan_title(tool_input))
        else:
            shown = activity(name, tool_input)
            allow = shown is None or await gate.confirm(AGENT_NAME, name, shown[1])
        reason = "" if allow else _NOT_CONFIRMED
        self.decisions[gate.call_id(native_id)] = (allow, tool_input, reason)
        return allow, reason

    async def _ask_user(self, tool_input: dict) -> tuple[bool, dict, str]:
        """Each question on the task card in turn; answered the way the Claude Agent SDK does."""
        answers = {}
        try:
            for text, request, labels, multi in question_cards(tool_input):
                answer = chosen(labels, (await self.host.request_input(request)).value, multi)
                if answer is None:
                    return False, tool_input, _NOT_ASKED
                answers[text] = answer
        except AgentRequestError:
            return False, tool_input, _NOT_ASKED
        if not answers:
            return False, tool_input, _NOT_ASKED
        return True, {**tool_input, "answers": answers}, ""

    def _tool_started(self, events: ExternalEvents, block: dict) -> Iterator[AgentBackendEvent]:
        call_id = GateBridge.call_id(block.get("id"))
        tool_input = block.get("input") if isinstance(block.get("input"), dict) else {}
        shown = activity(str(block.get("name") or ""), tool_input)
        if shown is None or call_id in self.shown:
            return
        self.shown.add(call_id)
        yield from events.tool_started(call_id, *shown)
        if call_id in self.results:  # Its result came first.
            yield from events.tool_finished(call_id, failed=self.results[call_id])

    async def _tool_results(self, events: ExternalEvents, gate: GateBridge, message: dict) -> list[AgentBackendEvent]:
        body = message.get("message") if isinstance(message.get("message"), dict) else {}
        content = body.get("content")
        out: list[AgentBackendEvent] = []
        for block in content if isinstance(content, list) else ():
            if not isinstance(block, dict) or block.get("type") != "tool_result":
                continue
            call_id = GateBridge.call_id(block.get("tool_use_id"))
            failed = block.get("is_error") is True
            self.results[call_id] = failed
            await gate.settle(call_id, is_error=failed)
            steps = self.plan.after(call_id, _text(block.get("content")), failed=failed)
            if steps is not None:
                await gate.plan(steps)
            out.extend(events.tool_finished(call_id, failed=failed))
        return out

    # ----- the model's words -------------------------------------------------

    def _stream(self, events: ExternalEvents, message: dict) -> Iterator[AgentBackendEvent]:
        if message.get("parent_tool_use_id"):
            return  # A subagent's words are its own; only its tool calls are shown.
        event = message.get("event") if isinstance(message.get("event"), dict) else {}
        kind = event.get("type")
        if kind == "message_start":
            started = event.get("message") if isinstance(event.get("message"), dict) else {}
            native = started.get("id")
            if native:
                self.streamed.add(native)
            self.message_id = native
            yield from events.begin_message()
        elif kind == "content_block_delta":
            delta = event.get("delta") if isinstance(event.get("delta"), dict) else {}
            if delta.get("type") == "text_delta":
                yield from events.say(str(delta.get("text") or ""))
            elif delta.get("type") == "thinking_delta":
                yield from events.think(str(delta.get("thinking") or ""))

    def _assistant(self, events: ExternalEvents, message: dict) -> Iterator[AgentBackendEvent]:
        """Tool calls, plus the words of messages that came whole instead of as deltas."""
        body = message.get("message") if isinstance(message.get("message"), dict) else {}
        content = [block for block in body.get("content") or () if isinstance(block, dict)]
        native = body.get("id")
        whole = not message.get("parent_tool_use_id") and native not in self.streamed
        if whole and native != self.message_id and any(block.get("type") in ("text", "thinking") for block in content):
            self.message_id = native
            yield from events.begin_message()
        for block in content:
            kind = block.get("type")
            if kind == "tool_use":
                yield from self._tool_started(events, block)
            elif whole and kind == "thinking":
                yield from events.think(str(block.get("thinking") or ""))
            elif whole and kind == "text":
                yield from events.say(str(block.get("text") or ""))

    def _finish(self, events: ExternalEvents, result: dict, cost: float | None) -> Iterator[AgentBackendEvent]:
        usage = result.get("usage")
        if isinstance(usage, dict):
            yield events.set_usage(
                sum(_count(usage.get(key)) for key in _INPUT_TOKENS),
                _count(usage.get("output_tokens")),
                cost,
            )
        failed = result.get("is_error") is True or result.get("subtype") != "success"
        yield from events.end_message()
        answer = result.get("result")
        if not failed and isinstance(answer, str) and answer.strip() and answer.strip() != events.summary.strip():
            yield from events.end_message(text=answer)
        yield from events.finish()
        stop_reason = str(result.get("stop_reason") or result.get("subtype") or "")
        if self.cancelled:
            completion = events.completion("cancelled", stop_reason=stop_reason)
        elif not failed:
            completion = events.completion("succeeded", stop_reason=stop_reason)
        else:
            error = _result_fault(result, events.redacted).error
            completion = events.completion("failed", error=error, stop_reason=stop_reason)
        yield events.event("task.completed", completion)

    # ----- stopping ----------------------------------------------------------

    async def cancel(self) -> None:
        """Interrupt the turn, then end the program."""
        self.cancelled = True
        process = self.process
        if process is None:
            return
        try:
            await process.send(
                {"type": "control_request", "request_id": self._request_id(), "request": {"subtype": "interrupt"}}
            )
        except AgentRequestError:
            pass  # Already gone.
        await process.stop()

    async def close(self) -> None:
        process, self.process = self.process, None
        if process is not None:
            await process.stop()


async def _next(stream) -> dict | None:
    try:
        return await stream.__anext__()
    except StopAsyncIteration:
        return None


async def _reply(process: AgentProcess, request_id, response: dict) -> None:
    await process.send(
        {"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": response}}
    )


async def _reply_error(process: AgentProcess, request_id, error: str) -> None:
    await process.send(
        {"type": "control_response", "response": {"subtype": "error", "request_id": request_id, "error": error}}
    )


def _count(value: object) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 else 0


def _text(content: object) -> str:
    """A tool result's text, whether it came as a string or as blocks."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(block.get("text") or "") for block in content if isinstance(block, dict))
    return ""


def _error_text(result: dict) -> str:
    errors = result.get("errors")
    parts = [str(error) for error in errors if isinstance(error, str)] if isinstance(errors, list) else []
    if result.get("is_error") is True and isinstance(result.get("result"), str):
        parts.append(result["result"])
    return "\n".join(parts)


def _needs_sign_in(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in _SIGN_IN_MARKERS)


def _result_fault(result: dict, redact) -> AgentRequestError:
    detail = _error_text(result)
    if payment_refused(detail):
        return quota_fault("Claude Code reported a billing or quota limit")
    if _needs_sign_in(detail):
        return fault("AUTH_REQUIRED", _SIGN_IN)
    subtype = result.get("subtype")
    if subtype == "error_max_turns":
        return fault("BACKEND_UNAVAILABLE", "Claude Code reached its turn limit")
    if subtype == "error_max_budget_usd":
        return fault("BACKEND_UNAVAILABLE", "Claude Code reached its spending limit")
    lines = redact(detail).strip().splitlines()
    first = lines[0].strip()[:200] if lines else ""
    return fault("BACKEND_UNAVAILABLE", "Claude Code stopped with an error" + (f": {first}" if first else ""))


async def _startup_fault(process: AgentProcess, result: dict) -> AgentRequestError:
    """Why Claude Code ended before it took the task."""
    if result.get("startup_failure_reason") == "resume_target_not_found":
        return fault("SESSION_RESUME_UNAVAILABLE", "Claude Code no longer has this conversation")
    child = process.process
    if child is not None:
        try:
            await asyncio.wait_for(child.wait(), 2)
        except asyncio.TimeoutError:
            pass
        await asyncio.sleep(0.1)  # The stderr reader takes the last lines.
    detail = "\n".join(part for part in (_error_text(result), process.last_error_lines()) if part)
    log.warning("Claude Code did not start: %s", redact_text(detail)[-2000:])
    if payment_refused(detail):
        return quota_fault("Claude Code reported a billing or quota limit")
    if _needs_sign_in(detail):
        return fault("AUTH_REQUIRED", _SIGN_IN)
    return fault("BACKEND_UNAVAILABLE", "Claude Code could not start")


__all__ = ["ClaudeCodeAdapter"]
