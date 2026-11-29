"""Caller-facing and worker-facing Protocol ports for the Agent SDK."""

from __future__ import annotations

from collections.abc import AsyncIterator, Sequence
from typing import NewType, Protocol, runtime_checkable

from sdk.agent.events import AgentBackendEvent, AgentEventPage
from sdk.agent.tasks import (
    AgentArtifactContent,
    AgentBackendConfig,
    AgentCancellationReceipt,
    AgentDelegationRequest,
    AgentDelivery,
    AgentHostToolCall,
    AgentHostToolResult,
    AgentInputAnswer,
    AgentInputRequest,
    AgentSession,
    AgentSessionConfig,
    AgentSessionPage,
    AgentSessionRequest,
    AgentTask,
    AgentTaskExecution,
    AgentTaskPage,
    AgentTaskReceipt,
    AgentTaskRequest,
)
from sdk.agent.types import (
    AgentBackendDescriptor,
    AgentError,
    AgentErrorCode,
    AgentOrigin,
    AgentRequestError,
    AgentTaskStatus,
)

# Adapter-private in-process value. It must never enter a public DTO or IPC frame.
AgentBackendSessionHandle = NewType("AgentBackendSessionHandle", object)


@runtime_checkable
class AgentClient(Protocol):
    """Task API bound to a trusted caller; short failures raise AgentRequestError.

    Implementations own authorization, idempotency, storage and lifecycle.
    Returning a receipt must not wait for model generation to finish.
    """

    def list_backends(self) -> tuple[AgentBackendDescriptor, ...]: ...
    def list_sessions(self, *, cursor: str | None = None, limit: int = 100) -> AgentSessionPage: ...
    def create_session(self, request: AgentSessionRequest) -> AgentSession: ...
    def submit_task(self, request: AgentTaskRequest) -> AgentTaskReceipt: ...
    def list_tasks(
        self, *, session_id: str | None = None, statuses: Sequence[AgentTaskStatus] = (),
        cursor: str | None = None, limit: int = 100,
    ) -> AgentTaskPage: ...
    def get_task(self, task_id: str) -> AgentTask: ...
    def read_events(self, task_id: str, *, after_seq: int = 0, limit: int = 100) -> AgentEventPage: ...
    def cancel_task(self, task_id: str, *, reason: str = "") -> AgentCancellationReceipt: ...
    def respond_input(self, task_id: str, answer: AgentInputAnswer) -> AgentTask: ...
    def read_artifact(self, artifact_id: str, *, revision: str) -> AgentArtifactContent: ...
    def detach_task(self, task_id: str) -> AgentTask: ...
    def close_session(self, session_id: str) -> None: ...


@runtime_checkable
class AgentRequester(Protocol):
    """Narrow, chat-bound delegation port; no backend or caller selection."""

    def request_agent(self, request: AgentDelegationRequest) -> AgentTaskReceipt: ...
    def get_agent_task(self, task_id: str) -> AgentTask: ...
    def cancel_agent_task(self, task_id: str) -> AgentTask: ...


@runtime_checkable
class AgentDelegationInbox(Protocol):
    """Chat lifecycle port, separate from tools visible to the role model."""

    def read_deliveries(self, *, limit: int = 100) -> tuple[AgentDelivery, ...]: ...
    def ack_delivery(self, delivery_id: str) -> None: ...
    def invalidate_origin(self, origin: AgentOrigin, *, reason: str) -> None: ...


@runtime_checkable
class AgentHostPort(Protocol):
    """Task-bound worker callbacks. The host executes and authorizes tools."""

    async def invoke_tool(self, request: AgentHostToolCall) -> AgentHostToolResult: ...
    async def request_input(self, request: AgentInputRequest) -> AgentInputAnswer: ...


@runtime_checkable
class AgentBackend(Protocol):
    """Backend adapter used exclusively inside the independent Agent worker.

    ``run`` returns an async iterator, not an awaitable returning an iterator.
    It emits exactly one task.completed after all automatic work settles.
    ``cancel`` requests stopping; completion still reports the actual outcome.
    The worker reader must remain responsive while these operations execute.
    """

    async def initialize(self, config: AgentBackendConfig) -> AgentBackendDescriptor: ...
    async def open_session(self, config: AgentSessionConfig) -> AgentBackendSessionHandle: ...
    def run(
        self, session: AgentBackendSessionHandle, task: AgentTaskExecution, host: AgentHostPort,
    ) -> AsyncIterator[AgentBackendEvent]: ...
    async def cancel(self, attempt_id: str) -> None: ...
    async def respond(self, input_request_id: str, answer: AgentInputAnswer) -> None: ...
    async def close_session(self, session: AgentBackendSessionHandle) -> None: ...
    async def shutdown(self) -> None: ...


class NullAgentRequester:
    """Unavailable default. Never invents a task ID or a successful receipt."""

    @staticmethod
    def _unavailable() -> AgentRequestError:
        return AgentRequestError(AgentError(
            code=AgentErrorCode.BACKEND_UNAVAILABLE,
            message="Agent is not enabled or its backend is unavailable.",
        ))

    def request_agent(self, request: AgentDelegationRequest) -> AgentTaskReceipt:
        raise self._unavailable()

    def get_agent_task(self, task_id: str) -> AgentTask:
        raise self._unavailable()

    def cancel_agent_task(self, task_id: str) -> AgentTask:
        raise self._unavailable()
