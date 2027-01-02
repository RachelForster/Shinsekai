"""Host tool call validation, user confirmation, idempotent recording and result checking.

A call that names local paths (``core.agent.permissions.host_tool_paths``) is first decided
against the task's authorized folders like the executor's own reads
(``check_host_tool_paths``): outside them the user is asked, and the call runs
on exactly the real paths that were checked.

A call whose declared effects write, send data out, may cost money or are
unknown (``core.agent.permissions.tool_effects``) then waits for the real user's yes on the
same confirmation channel the executor's built-in tools use. Both are asked
after the call passed every other check and before anything is recorded as
started, so a refusal, an expired card or a restart in between never reaches
the tool. Folders removed while a card waited void the path decision.
"""

from __future__ import annotations

import re

from ai.tools.tool_manager import ToolManager
from core.agent.permissions.host_tool_effects import host_tool_effects, invoked_plugin_tool
from core.agent.permissions.tool_effects import (
    ToolEffects,
    decide_tool_call,
    has_routine_effects,
)
from sdk.agent import (
    AgentEffect,
    AgentError,
    AgentHostToolCall,
    AgentHostToolResult,
    AgentTask,
)
from sdk.logging.redaction import REDACTED, redact_text
from application.agent.apply_approval_level import approval_step
from application.agent.permissions.check_host_tool_paths import AgentHostToolPaths
from application.agent.permissions.check_native_tool import (
    _CONFIRM_ATTEMPTS,
    _UNSETTLED,
    admits_decided_call,
)
from application.agent.execution.record_task_events import _fingerprint
from application.agent.record_work_plan import WORK_PLAN_TOOL

# Confirmation card per decision reason (frontend ``agent.confirm.*`` messages).
CONFIRM_MESSAGE_KEYS = {
    "unknown": "agent.confirm.hostUnknown",
    "write": "agent.confirm.hostWrite",
    "send": "agent.confirm.hostSend",
    "cost": "agent.confirm.hostCost",
}
_DETAIL_ITEMS, _DETAIL_CHARS, _DETAIL_DEPTH = 8, 80, 3
_SENSITIVE_KEY = re.compile(
    r"api[_-]?key|authorization|credential|password|secret|cookie|token", re.IGNORECASE
)


def _flatten(value: object, path: str, out: list[str], depth: int) -> None:
    if isinstance(value, dict) and depth < _DETAIL_DEPTH:
        for key, item in value.items():
            _flatten(item, f"{path}.{key}" if path else str(key), out, depth + 1)
    elif _SENSITIVE_KEY.search(path.rpartition(".")[2]):
        out.append(f"{path}={REDACTED}")
    elif isinstance(value, (dict, list)):
        out.append(f"{path}=[{len(value)}]")
    else:
        out.append(f"{path}={str(value)[:_DETAIL_CHARS]}")


def describe_call(arguments: dict) -> str:
    """A short ``key=value`` summary of what the user is asked to approve."""
    lines: list[str] = []
    for key, value in arguments.items():
        if key == "operation":
            continue
        # ``params`` and ``body`` only wrap the operation's real arguments.
        _flatten(value, "" if key in ("params", "body") else str(key), lines, 1)
    text = "\n".join(lines[:_DETAIL_ITEMS])
    return redact_text(text + "\n…" if len(lines) > _DETAIL_ITEMS else text)


class AgentHostToolGate(AgentHostToolPaths):
    """Admits a worker tool call only if task, profile, limits, schema, folders and user allow it."""

    def _tool_error(
        self,
        call: AgentHostToolCall,
        code: str,
        message: str,
        *,
        state: str | None = None,
    ) -> AgentHostToolResult:
        effects = (
            (AgentEffect(call_id=call.call_id, tool_name=call.name, state=state),)
            if state
            else ()
        )
        return AgentHostToolResult(
            call_id=call.call_id,
            ok=False,
            error=AgentError(code=code, message=message),
            effects=effects,
        )

    def _stopped(self, task, decided_for: str | None = None) -> bool:
        """Task ended, is stopping, or its role-chat origin is gone. Holds ``_cv``.

        ``decided_for``: the attempt a decided call belongs to; the task may be
        asking the user about another call meanwhile (``admits_decided_call``).
        """
        return (
            not admits_decided_call(task, decided_for)
            or self._closing
            or (
                task.origin.kind == "roleplay"
                and task.lifetime == "origin-bound"
                and not self.origin_valid(task.origin)
            )
        )

    def _release(self, task_id: str, key: tuple[str, str]) -> None:
        """The call has settled; a completion held for it may finish now.
        Holds ``_cv`` inside a store transaction."""
        self._inflight.discard(key)
        pending = self._pending_completion.get(task_id)
        if pending and not any(item[0] == task_id for item in self._inflight):
            self._finish(self._task(task_id), pending)
        self._cv.notify_all()

    def _call_effects(self, call: AgentHostToolCall, effect_kind: str) -> ToolEffects:
        invoked = invoked_plugin_tool(call.name, call.arguments)
        if invoked is not None and invoked[0]:
            # Same declaration role chat uses for this tool (its SDK risk). The
            # bridge runs a tool by this name only if it belongs to that plugin.
            found = ToolManager().get_tool_effects(*invoked)
            if found is not None:
                return found
        return host_tool_effects(call.name, effect_kind, call.arguments)

    def _user_refusal(
        self, task_id: str, call: AgentHostToolCall, effect_kind: str
    ) -> AgentHostToolResult | None:
        """Ask the user when the call's effects need it; ``None`` lets it run."""
        effects = self._call_effects(call, effect_kind)
        decision = decide_tool_call(effects)
        if decision.verdict == "allow":
            return None
        operation = call.arguments.get("operation")
        operation = operation if isinstance(operation, str) else call.name
        detail = describe_call(call.arguments)
        kinds = ",".join(sorted(effects.kinds)) if effects.known else "unknown"
        with self._cv:
            task = self._task(task_id)
        step = approval_step(
            task,
            {"tool": call.name, "operation": operation, "arguments": detail, "effects": kinds},
            routine=has_routine_effects(effects),
        )
        if self.approvals.covers(step):
            return None
        answer = self._confirm_with_user(
            task_id,
            CONFIRM_MESSAGE_KEYS.get(decision.reason, CONFIRM_MESSAGE_KEYS["unknown"]),
            {
                "tool": call.name,
                "operation": operation,
                "detail": detail,
                # Kept with the request as the record of what was authorized.
                "subject": effects.subject,
                "effects": kinds,
            },
            f"Allow the assistant to run {operation} ({decision.reason})?",
        )
        if answer:
            return None
        return self._tool_error(
            call,
            "TOOL_DENIED",
            "The user did not allow this operation; it was not run",
            state="not_applied",
        )

    def _admit(
        self, task: AgentTask, call: AgentHostToolCall, tool, fingerprint: str, denied
    ):
        """Ask what the call needs, then record it as started, or as refused.

        Returns the recorded refusal, or the task and the call to run (its
        paths pinned to the ones checked). Folders removed while a card waited
        void the path decision, which is made again; the effect card is asked
        once. The task must still run ``attempt``, the one the call came from.
        Holds the call's in-flight mark, released here when refused.
        """
        task_id, attempt = task.task_id, task.attempt_id
        key = (task_id, call.call_id)
        consent, effects_asked, attempts = None, False, 0
        while True:
            attempts += 1
            if denied is None:
                refused, consent = self._path_refusal(task_id, call)
                if refused:
                    denied = self._tool_error(
                        call, "TOOL_DENIED", refused, state="not_applied"
                    )
            if denied is None and not effects_asked:
                effects_asked = True
                denied = self._user_refusal(task_id, call, tool.definition.effect_kind)
            operation = None if denied or call.name == WORK_PLAN_TOOL else "host:" + call.call_id
            with self._tool_transaction(task, operation) as blocked:
                task = self._task(task_id)
                if denied is None and self._stopped(task, attempt):
                    denied = self._tool_error(
                        call,
                        "TOOL_DENIED",
                        "Task is stopping or its origin is no longer valid",
                        state="not_applied",
                    )
                if denied is None and blocked:
                    self._release(task_id, key)
                    return self._tool_error(call, "LIMIT_EXCEEDED", blocked), task, call
                if denied is None and not self._consent_current(consent):
                    if attempts < _CONFIRM_ATTEMPTS:
                        continue  # Decided under folders that were removed since.
                    denied = self._tool_error(
                        call, "TOOL_DENIED", _UNSETTLED, state="not_applied"
                    )
                self._store.begin_tool(
                    task_id,
                    call.call_id,
                    fingerprint,
                    call.name,
                    tool.definition.effect_kind if tool else "execute",
                    operation_id=None if denied else operation,
                )
                self._append(task, "tool.started", {"call": call.to_wire()})
                if denied:
                    self._store.finish_tool(task_id, call.call_id, denied.to_wire())
                    self._append(task, "tool.completed", {"result": denied.to_wire()})
                    self._release(task_id, key)
                    return denied, task, call
                self._remember_consent(task, consent)
                return None, task, self._pinned(call, consent)

    def _invoke_tool(
        self, task_id: str, call: AgentHostToolCall
    ) -> AgentHostToolResult:
        key, fingerprint = (task_id, call.call_id), _fingerprint(call.to_wire())
        with self._cv:
            self._wait_for_user(task_id)  # Another call's card first, then this one.
            while key in self._inflight:
                # The same call is still being confirmed or run: wait for its outcome.
                self._cv.wait(timeout=0.1)
            previous = self._store.tool_call(*key)
            if previous:
                if previous["fingerprint"] != fingerprint:
                    return self._tool_error(
                        call,
                        "IDEMPOTENCY_CONFLICT",
                        "Tool call ID has different arguments",
                    )
                return (
                    AgentHostToolResult.model_validate_json(previous["result"])
                    if previous["result"]
                    else self._tool_error(
                        call,
                        "WORKER_LOST",
                        "Previous tool outcome is unknown; it will not be executed again",
                        state="unknown" if previous["effect_kind"] != "read" else None,
                    )
                )
            task = self._task(task_id)
            record = self._session_record(task.session_id)
            tool = self.tools.get(call.name)
            if self._stopped(task):
                return self._tool_error(
                    call,
                    "TOOL_DENIED",
                    "Task is stopping or its origin is no longer valid",
                )
            denied = None
            slot = self._slot_for(task_id)
            if tool is None or call.name not in record["profile"]["toolNames"] or (
                slot and slot.route and call.name != WORK_PLAN_TOOL
            ):
                denied = self._tool_error(
                    call,
                    "TOOL_DENIED",
                    "Tool is not available to this task",
                    state="not_applied",
                )
            else:
                try:
                    tool.input_model.model_validate(call.arguments)
                except Exception:
                    denied = self._tool_error(
                        call,
                        "INVALID_REQUEST",
                        "Tool arguments do not match the registered schema",
                        state="not_applied",
                    )
            self._inflight.add(key)
        try:
            denied, task, run = self._admit(task, call, tool, fingerprint, denied)
        except BaseException:
            # A failed approval, renewal or rolled-back admission must not block replays.
            with self._cv, self._store.transaction():
                self._release(task_id, key)
            raise
        if denied:
            return denied
        known_effects = ()
        try:
            result = tool.execute(task, run)
            if (
                not isinstance(result, AgentHostToolResult)
                or result.call_id != call.call_id
            ):
                raise ValueError("Invalid host tool result")
            result = AgentHostToolResult.model_validate(result.model_dump())
            if any(
                effect.call_id != call.call_id or effect.tool_name != call.name
                for effect in result.effects
            ):
                raise ValueError("Invalid host tool effect identity")
            known_effects = result.effects
            if result.ok:
                tool.output_model.model_validate(result.data)
            if tool.definition.effect_kind != "read" and not result.effects:
                # A write tool must report what actually happened, even after failure.
                raise ValueError("Write tool did not report its effect")
        except Exception:
            result = self._tool_error(
                call,
                "INVALID_REQUEST",
                "Host tool did not record a valid result",
                state=(
                    "unknown"
                    if tool.definition.effect_kind != "read" and not known_effects
                    else None
                ),
            )
            if known_effects:
                result = result.model_copy(update={"effects": known_effects})
        with self._cv, self._store.transaction():
            self._store.finish_tool(task_id, call.call_id, result.to_wire())
            self._append(
                self._task(task_id), "tool.completed", {"result": result.to_wire()}
            )
            self._release(task_id, key)
        return result
