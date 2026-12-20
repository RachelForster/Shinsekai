"""One worker per selected executor. The historical backend id stays wire-compatible."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path

from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from ai.agent.backends.external.session import ExternalSession, open_external_session
from ai.agent.backends.pi import PiAgentBackend
from core.agent.external_agents import (
    EXTERNAL_AGENTS, PROVIDER_DEFAULT, executor_descriptor, installation_ref, session_executor,
)
from core.agent.ipc import fault
from sdk.agent import (
    AgentBackendConfig,
    AgentBackendDescriptor,
    AgentRequestError,
    AgentSessionConfig,
    AgentTaskCompletion,
)


def _adapter(kind: str):
    """A fresh adapter for one attempt; imported only when that executor is used."""
    if kind == "claude":
        from ai.agent.backends.external.claude_code import ClaudeCodeAdapter

        return ClaudeCodeAdapter()
    if kind == "codex":
        from ai.agent.backends.external.codex import CodexAdapter

        return CodexAdapter()
    if kind == "antigravity":
        from ai.agent.backends.external.antigravity import AntigravityAdapter

        return AntigravityAdapter()
    if kind == "cursor":
        from ai.agent.backends.external.cursor import CursorAdapter

        return CursorAdapter()
    if kind == "dsh":
        from ai.agent.backends.external.dsh import DshAdapter

        return DshAdapter()
    raise fault("CAPABILITY_UNSUPPORTED", "Unknown task executor")


class ExecutorRouter:
    def __init__(self, pi: PiAgentBackend | None = None) -> None:
        self.pi = pi
        self.program: dict | None = None
        self.config: AgentBackendConfig | None = None
        self.adapter = None
        self.attempt_id: str | None = None
        self.cancelled_attempt: str | None = None

    async def initialize(self, config: AgentBackendConfig) -> AgentBackendDescriptor:
        self.config = config
        if "executor" in config.options:
            program = config.options["executor"]
            if not isinstance(program, dict) or program.get("id") not in EXTERNAL_AGENTS:
                raise fault("CAPABILITY_UNSUPPORTED", "Unknown task executor")
            kind = program["id"]
            executable = Path(str(program.get("executable") or ""))
            if not config.state_ref or not executable.is_absolute() or not executable.is_file():
                raise fault("BACKEND_UNAVAILABLE", "Executor installation is unavailable")
            if program.get("reference") != installation_ref(kind, executable):
                raise fault("SESSION_BACKEND_MISMATCH", "Executor path does not match its binding")
            self.program = program
            return executor_descriptor(kind, config.backend_version)
        self.pi = self.pi or PiAgentBackend()
        return await self.pi.initialize(config)

    async def open_session(self, config: AgentSessionConfig):
        if (config.backend_id, config.backend_version) != (self.config.backend_id, self.config.backend_version):
            raise fault("SESSION_BACKEND_MISMATCH", "Session belongs to a different backend")
        kind, reference = session_executor(config)
        if self.program:
            if (kind, reference) != (self.program["id"], self.program["reference"]):
                raise fault("SESSION_BACKEND_MISMATCH", "Worker belongs to a different executor")
            if config.model_ref not in (reference, PROVIDER_DEFAULT):
                raise fault("SESSION_BACKEND_MISMATCH", "Invalid external model binding")
            model = {"executor": kind, "executable": self.program["executable"]}
        elif kind == "builtin" and not reference and not config.model_ref.startswith("external:"):
            return await self.pi.open_session(config)
        else:
            # Only old, explicitly registered model-table entries may use the legacy route.
            model = self.config.options.get("models", {}).get(config.model_ref)
            if config.executor_id or not isinstance(model, dict) or model.get("executor") != kind:
                raise fault("SESSION_BACKEND_MISMATCH", "Executor is not registered in this worker")
        return open_external_session(dict(self.config.options), str(self.config.state_ref or ""), config, model)

    def run(self, session, task, host) -> AsyncIterator:
        if isinstance(session, ExternalSession):
            return self._run_external(session, task, host)
        return self.pi.run(session, task, host)

    async def _run_external(self, session: ExternalSession, task, host):
        adapter = self.adapter = _adapter(session.kind)
        self.attempt_id = task.attempt_id
        events = ExternalEvents(task.attempt_id)
        gate = GateBridge(host, task)
        submitted = False
        try:
            yield events.runtime("startup", "starting", "running")
            async for event in adapter.run(session, task, host, events, gate):
                if not submitted and event.type != "activity.updated":
                    submitted = True
                yield event
        except AgentRequestError as exc:
            if self.cancelled_attempt == task.attempt_id:
                raise asyncio.CancelledError()
            if submitted and exc.error.code in ("WORKER_LOST", "PROTOCOL_MISMATCH"):
                for event in events.finish():
                    yield event
                yield events.event("task.completed", AgentTaskCompletion(status="interrupted", error=exc.error))
            else:
                raise
        finally:
            await adapter.close()
            self.adapter, self.attempt_id = None, None

    async def cancel(self, attempt_id: str) -> None:
        if self.adapter is not None and attempt_id == self.attempt_id:
            self.cancelled_attempt = attempt_id
            await self.adapter.cancel()
            return
        if self.pi:
            await self.pi.cancel(attempt_id)

    async def respond(self, input_request_id, answer) -> None:
        pass  # HostPort.request_input resolves the waiting call.

    async def close_session(self, session) -> None:
        if not isinstance(session, ExternalSession):
            await self.pi.close_session(session)

    async def shutdown(self) -> None:
        if self.adapter is not None:
            await self.adapter.cancel()
        if self.pi:
            await self.pi.shutdown()


__all__ = ["ExecutorRouter"]
