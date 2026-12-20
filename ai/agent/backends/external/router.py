"""The worker's ``pi`` backend: Pi itself, plus installed coding agents for chosen profiles.

A profile whose model reference names an executor (``{"executor": "claude", ...}``
in ``options["models"]``) runs on that program; every other session runs on Pi.
Sessions keep the ``pi`` backend id, so the host's records stay unchanged.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

from ai.agent.backends.external.events import ExternalEvents
from ai.agent.backends.external.gate import GateBridge
from ai.agent.backends.external.session import ExternalSession, open_external_session
from ai.agent.backends.pi import PiAgentBackend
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
        self.pi = pi or PiAgentBackend()
        self.config: AgentBackendConfig | None = None
        self.adapter = None
        self.attempt_id: str | None = None
        self.cancelled_attempt: str | None = None

    async def initialize(self, config: AgentBackendConfig) -> AgentBackendDescriptor:
        descriptor = await self.pi.initialize(config)
        self.config = config
        return descriptor

    def _executor_model(self, model_ref: str) -> dict | None:
        model = (self.config.options.get("models", {}) if self.config else {}).get(model_ref)
        return model if isinstance(model, dict) and model.get("executor") else None

    async def open_session(self, config: AgentSessionConfig):
        model = self._executor_model(config.model_ref)
        if model is None:
            return await self.pi.open_session(config)
        if (config.backend_id, config.backend_version) != (self.config.backend_id, self.config.backend_version):
            raise fault("SESSION_BACKEND_MISMATCH", "Session belongs to a different backend")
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
        await self.pi.cancel(attempt_id)

    async def respond(self, input_request_id, answer) -> None:
        pass  # HostPort.request_input resolves the waiting call.

    async def close_session(self, session) -> None:
        if not isinstance(session, ExternalSession):
            await self.pi.close_session(session)

    async def shutdown(self) -> None:
        if self.adapter is not None:
            await self.adapter.cancel()
        await self.pi.shutdown()


__all__ = ["ExecutorRouter"]
