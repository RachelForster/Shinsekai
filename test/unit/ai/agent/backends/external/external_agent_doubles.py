"""Shared doubles for the installed-agent adapter tests: a recording host and a session.

A uniquely named module (not ``conftest``) so tests import it without clashing with
other folders' ``conftest`` modules.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from ai.agent.backends.external.session import ExternalSession
from sdk.agent import (
    AgentHostToolResult,
    AgentInputAnswer,
    AgentNativeToolVerdict,
    AgentSessionConfig,
    AgentTaskExecution,
    AgentTaskRequest,
    AgentToolDefinition,
)

DEEP_TOOLS = ("read", "bash", "powershell", "edit", "write", "grep", "find", "ls")


class RecordingHost:
    """Answers gate checks from ``verdicts`` (tool name -> allow) and records every call."""

    def __init__(self, verdicts: dict[str, bool] | None = None, answer: object = True) -> None:
        self.verdicts = verdicts or {}
        self.answer = answer
        self.checks = []
        self.settlements = []
        self.tool_calls = []
        self.inputs = []

    async def check_native_tool(self, request):
        self.checks.append(request)
        allow = self.verdicts.get(request.tool_name, True)
        return AgentNativeToolVerdict(
            call_id=request.call_id,
            allow=allow,
            arguments=dict(request.arguments) if allow else None,
            reason="" if allow else "The user did not allow this",
        )

    async def settle_native_tool(self, request):
        self.settlements.append(request)

    async def invoke_tool(self, call):
        self.tool_calls.append(call)
        return AgentHostToolResult(call_id=call.call_id, ok=True, data={"recorded": 1})

    async def request_input(self, request):
        self.inputs.append(request)
        return AgentInputAnswer(input_request_id=request.input_request_id, value=self.answer)


def make_task(text: str = "do it", *, plan: bool = True, tool_gate: bool = True) -> AgentTaskExecution:
    request = AgentTaskRequest(
        request_id="request-1",
        session_id="as-deep",
        origin={"kind": "user", "callerId": "test"},
        input={"text": text},
        lifetime="detached",
    )
    plan_tool = AgentToolDefinition(
        name="shinsekai.plan",
        description="steps",
        input_schema={"type": "object"},
        output_schema={"type": "object"},
        effect_kind="read",
    )
    tools = (plan_tool,) if plan else ()
    return AgentTaskExecution(
        task_id="task-1",
        attempt_id="attempt-1",
        request=request,
        tools=tools,
        native_tools=DEEP_TOOLS,
        tool_gate=tool_gate,
    )


def make_session(tmp_path: Path, kind: str, executable: Path | None = None) -> ExternalSession:
    root = tmp_path / "as-deep"
    workspace = root / "workspace"
    workspace.mkdir(parents=True)
    config = AgentSessionConfig(
        session_id="as-deep",
        backend_id="pi",
        backend_version="1",
        profile_id="deep",
        model_ref=f"external:{kind}:test",
        system_policy_ref="agent:deep",
    )
    return ExternalSession(
        config=config,
        kind=kind,
        executable=executable or Path(sys.executable),
        root=root,
        workspace=workspace,
        policy="Test policy.",
        marker={"snapshot": {"executor": kind}, "hasRun": False, "external": {}},
    )


async def collect(adapter, session, task, host):
    """Run one attempt the way the router does and return its events."""
    events = ExternalEvents(task.attempt_id)
    gate = GateBridge(host, task)
    out = []
    try:
        async for event in adapter.run(session, task, host, events, gate):
            out.append(event)
    finally:
        await adapter.close()
    return out
