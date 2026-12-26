"""Deterministic backend for process and host-tool contract checks, without an LLM."""

from __future__ import annotations

import asyncio
import json
import os
from datetime import datetime, timezone
from collections.abc import AsyncIterator

from sdk.agent import (
    AgentBackendCapabilities,
    AgentBackendConfig,
    AgentBackendDescriptor,
    AgentBackendEvent,
    AgentBackendSessionHandle,
    AgentHostPort,
    AgentHostToolCall,
    AgentInputRequest,
    AgentInputAnswer,
    AgentNativeToolCheck,
    AgentNativeToolSettlement,
    AgentSessionConfig,
    AgentTaskExecution,
    AgentTaskCompletion,
    AgentResult,
    AgentRequestError,
)


async def _native_step(host, step: dict) -> dict:
    """Emulate a gated built-in tool: ask the host, then act only as allowed."""
    await asyncio.sleep(float(step.get("pauseMs", 0)) / 1000)
    verdict = await host.check_native_tool(
        AgentNativeToolCheck(
            call_id=step["callId"],
            tool_name=step["tool"],
            arguments=step.get("arguments", {}),
            process_id=os.getpid(),
        )
    )
    if not verdict.allow:
        return {"callId": step["callId"], "allowed": False, "reason": verdict.reason}
    arguments = verdict.arguments or step.get("arguments", {})
    path = arguments.get("path")
    outcome = {"callId": step["callId"], "allowed": True, "path": path}
    marker = step.get("unlessContains")
    if marker and path and os.path.isfile(path):
        with open(path, encoding="utf-8", newline="") as handle:
            if marker in handle.read():  # A careful successor reads first.
                outcome["skipped"] = True
    if step["tool"] == "edit" and not outcome.get("skipped"):
        with open(path, encoding="utf-8", newline="") as handle:
            text = handle.read()
        for edit in arguments["edits"]:
            text = text.replace(edit["oldText"], edit["newText"], 1)
        text = step.get("writeInstead", text)  # Emulates a torn or foreign write.
        with open(path, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
    elif step["tool"] == "write" and not outcome.get("skipped"):
        with open(path, "w", encoding="utf-8", newline="") as handle:
            handle.write(arguments["content"])
    elif step["tool"] == "read":
        with open(path, encoding="utf-8", newline="") as handle:
            outcome["text"] = handle.read()
    elif step["tool"] == "ls":
        outcome["entries"] = sorted(os.listdir(path))
    if step.get("crashAfterApply"):
        os._exit(23)  # Lost after the write landed, before it was reported.
    await host.settle_native_tool(
        AgentNativeToolSettlement(
            call_id=step["callId"], tool_name=step["tool"], is_error=step.get("reportError", False)
        )
    )
    return outcome


class MockAgentBackend:
    async def initialize(self, config: AgentBackendConfig) -> AgentBackendDescriptor:
        return AgentBackendDescriptor(
            backend_id=config.backend_id,
            version="1",
            availability="ready",
            capabilities=AgentBackendCapabilities(
                host_tools=True,
                tool_policy_enforcement=True,
                streaming_text=True,
                interactive_input=True,
                structured_output=True,
            ),
        )

    async def open_session(
        self, config: AgentSessionConfig
    ) -> AgentBackendSessionHandle:
        return AgentBackendSessionHandle({"sessionId": config.session_id})

    async def run(
        self,
        session: AgentBackendSessionHandle,
        task: AgentTaskExecution,
        host: AgentHostPort,
    ) -> AsyncIterator[AgentBackendEvent]:
        # The explicit mock:plan context is a test script, never a system prompt.
        plan, checkpoint = {}, None
        for context in task.request.context:
            if context.kind == "text" and context.source == "mock:plan":
                plan = json.loads(context.text)
            if context.kind == "text" and context.source == "host:handoff":
                checkpoint = json.loads(context.text)
        if checkpoint is not None:
            # A successor follows the plan's handoff part, as a model would.
            plan = plan.get("handoff", {})
        seq = 0

        def event(kind: str, payload: dict) -> AgentBackendEvent:
            nonlocal seq
            seq += 1
            return AgentBackendEvent(
                attempt_id=task.attempt_id,
                worker_seq=seq,
                timestamp=datetime.now(timezone.utc),
                type=kind,
                payload=payload,
            )

        yield event(
            "message.delta",
            {"messageId": "mock-message", "delta": "Checking the task."},
        )
        await asyncio.sleep(float(plan.get("delayMs", 0)) / 1000)
        if plan.get("crash"):
            os._exit(23)
        data = {
            "workerPid": os.getpid(),
            "text": task.request.input.text,
            "tools": [],
            # What the host asked the backend to enforce for this attempt.
            "execution": {
                "toolGate": task.tool_gate,
                "nativeTools": (
                    list(task.native_tools) if task.native_tools is not None else None
                ),
            },
        }
        if checkpoint is not None:
            data["checkpoint"] = checkpoint
        if plan.get("question"):
            answer = await host.request_input(
                AgentInputRequest(
                    input_request_id="mock-question",
                    kind="question",
                    question=plan["question"],
                )
            )
            data["answer"] = answer.value
        for value in plan.get("tools", []):
            result = await host.invoke_tool(AgentHostToolCall.model_validate(value))
            if not result.ok:
                raise AgentRequestError(result.error)
            data["tools"].append(result.data)
        if plan.get("native"):
            data["native"] = [await _native_step(host, step) for step in plan["native"]]
        yield event(
            "message.completed",
            {"messageId": "mock-message", "text": task.request.input.text},
        )
        completion = AgentTaskCompletion(
            status="succeeded",
            result=AgentResult(
                summary=plan.get("summary", "Mock task completed."),
                data=data,
            ),
        )
        yield event("task.completed", completion.to_wire())

    async def cancel(self, attempt_id: str) -> None:
        # Worker owns cancellation of the run coroutine for this backend.
        return None

    async def respond(self, input_request_id: str, answer: AgentInputAnswer) -> None:
        return None

    async def close_session(self, session: AgentBackendSessionHandle) -> None:
        return None

    async def shutdown(self) -> None:
        return None
