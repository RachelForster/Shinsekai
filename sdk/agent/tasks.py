"""Session, task, tool, artifact, and delegation DTO contracts for the Agent SDK."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import ConfigDict, Field, JsonValue, StrictBool, model_validator

from sdk.agent.types import (
    AgentContext,
    AgentContract,
    AgentError,
    AgentInput,
    AgentJsonObject,
    AgentLimits,
    AgentOrigin,
    AgentTaskStatus,
    _Identifier,
    _NonNegativeInt,
    _Text,
    _Timestamp,
)


class AgentSessionRequest(AgentContract):
    model_config = ConfigDict(extra="forbid")

    backend_id: _Identifier
    profile_id: _Identifier
    model_ref: _Identifier


class AgentSessionConfig(AgentContract):
    """Resolved configuration snapshot supplied to the worker by the host."""

    session_id: _Identifier
    backend_id: _Identifier
    backend_version: _Identifier
    profile_id: _Identifier
    model_ref: _Identifier
    system_policy_ref: _Identifier
    skill_refs: tuple[_Identifier, ...] = ()


class AgentSession(AgentSessionConfig):
    owner: AgentOrigin
    created_at: _Timestamp


class AgentTaskRequest(AgentContract):
    """Host-enriched submission, including provenance and execution policy."""

    model_config = ConfigDict(extra="forbid")

    request_id: _Identifier
    session_id: _Identifier
    origin: AgentOrigin
    input: AgentInput
    context: tuple[AgentContext, ...] = ()
    limits: AgentLimits = Field(default_factory=AgentLimits)
    lifetime: Literal["origin-bound", "detached"]


class AgentTaskReceipt(AgentContract):
    """Acceptance only; status may reflect an existing task on request replay."""

    task_id: _Identifier
    status: AgentTaskStatus = AgentTaskStatus.QUEUED
    message: str = ""


class AgentArtifact(AgentContract):
    artifact_id: _Identifier
    kind: _Identifier
    title: _Text
    mime_type: _Identifier
    size: _NonNegativeInt
    revision: _Identifier


class AgentEvidence(AgentContract):
    source_ref: _Identifier
    description: _Text


class AgentEffect(AgentContract):
    """Host-recorded effect; cancellation does not undo an applied operation."""

    call_id: _Identifier
    tool_name: _Identifier
    state: Literal["applied", "not_applied", "unknown"]
    resource_ref: _Identifier | None = None
    revision: _Identifier | None = None
    description: str = ""


class AgentResult(AgentContract):
    summary: str
    data: JsonValue = None
    artifacts: tuple[AgentArtifact, ...] = ()
    evidence: tuple[AgentEvidence, ...] = ()
    effects: tuple[AgentEffect, ...] = ()
    warnings: tuple[str, ...] = ()


def _validate_outcome(
    status: AgentTaskStatus, result: AgentResult | None, error: AgentError | None
) -> None:
    if status == AgentTaskStatus.SUCCEEDED and (result is None or error is not None):
        raise ValueError("succeeded requires a result and must not contain an error")
    if status in {AgentTaskStatus.FAILED, AgentTaskStatus.INTERRUPTED} and error is None:
        raise ValueError("failed/interrupted requires a structured error")
    if not status.is_terminal and (result is not None or error is not None):
        raise ValueError("nonterminal tasks cannot contain a final result/error")


class AgentTask(AgentTaskRequest):
    """Authoritative task snapshot, including partial results in a failed task."""

    model_config = ConfigDict(extra="ignore")

    task_id: _Identifier
    status: AgentTaskStatus
    attempt_id: _Identifier | None = None
    created_at: _Timestamp
    updated_at: _Timestamp
    result: AgentResult | None = None
    error: AgentError | None = None
    parent_task_id: _Identifier | None = None
    """Task this one took over from (an escalation handoff)."""
    root_task_id: _Identifier | None = None
    """First task of the handoff chain; cards group attempts by it."""
    escalated_to: _Identifier | None = None
    """Task that took over from this one."""

    @model_validator(mode="after")
    def _check_outcome(self) -> AgentTask:
        _validate_outcome(self.status, self.result, self.error)
        return self


class AgentTaskCompletion(AgentContract):
    status: AgentTaskStatus
    result: AgentResult | None = None
    error: AgentError | None = None

    @model_validator(mode="after")
    def _check_completion(self) -> AgentTaskCompletion:
        if not self.status.is_terminal:
            raise ValueError("task.completed requires a terminal status")
        _validate_outcome(self.status, self.result, self.error)
        return self


class AgentCancellationReceipt(AgentContract):
    """Accepted cancellation can still be cancelling rather than cancelled."""

    task: AgentTask
    accepted: StrictBool


class AgentInputOption(AgentContract):
    value: _Identifier
    label: _Text


class AgentInputRequest(AgentContract):
    input_request_id: _Identifier
    kind: Literal["question", "confirmation"]
    question: _Text
    options: tuple[AgentInputOption, ...] = ()
    expires_at: _Timestamp | None = None
    message_key: _Identifier | None = None
    """Host-issued request: UI message key that replaces ``question`` when known."""
    message_params: dict[str, str] = Field(default_factory=dict)


class AgentInputAnswer(AgentContract):
    model_config = ConfigDict(extra="forbid")

    input_request_id: _Identifier
    value: JsonValue


class AgentToolDefinition(AgentContract):
    name: _Identifier
    description: _Text
    input_schema: AgentJsonObject
    output_schema: AgentJsonObject
    effect_kind: Literal["read", "write", "execute"]
    required_capabilities: tuple[_Identifier, ...] = ()


class AgentHostToolCall(AgentContract):
    """Executed through a task-bound host port, without model-selected identity."""

    model_config = ConfigDict(extra="forbid")

    call_id: _Identifier
    name: _Identifier
    arguments: AgentJsonObject = Field(default_factory=dict)


class AgentHostToolResult(AgentContract):
    call_id: _Identifier
    ok: StrictBool
    data: JsonValue = None
    error: AgentError | None = None
    artifact_refs: tuple[_Identifier, ...] = ()
    effects: tuple[AgentEffect, ...] = ()

    @model_validator(mode="after")
    def _check_error(self) -> AgentHostToolResult:
        if self.ok == (self.error is not None):
            raise ValueError("failed tools require an error; successful tools must not have one")
        return self


class AgentUsage(AgentContract):
    input_tokens: _NonNegativeInt | None = None
    output_tokens: _NonNegativeInt | None = None
    total_tokens: _NonNegativeInt | None = None
    cost: Annotated[float, Field(ge=0)] | None = None
    currency: _Identifier | None = None

    @model_validator(mode="after")
    def _check_currency(self) -> AgentUsage:
        if self.cost is not None and self.currency is None:
            raise ValueError("reported cost requires a currency")
        return self


class AgentTaskPage(AgentContract):
    tasks: tuple[AgentTask, ...] = ()
    next_cursor: str | None = None


class AgentSessionPage(AgentContract):
    sessions: tuple[AgentSession, ...] = ()
    next_cursor: str | None = None


class AgentArtifactContent(AgentContract):
    artifact: AgentArtifact
    text: str | None = None
    download_ref: _Identifier | None = None

    @model_validator(mode="after")
    def _require_content(self) -> AgentArtifactContent:
        if (self.text is None) == (self.download_ref is None):
            raise ValueError("artifact content requires exactly one text or download reference")
        return self


class AgentDelivery(AgentContract):
    delivery_id: _Identifier
    task_id: _Identifier
    origin: AgentOrigin
    completion: AgentTaskCompletion

    @model_validator(mode="after")
    def _require_roleplay(self) -> AgentDelivery:
        if self.origin.kind != "roleplay":
            raise ValueError("roleplay deliveries require a roleplay origin")
        return self


class AgentDelegationRequest(AgentContract):
    """Role-model arguments only. All identity/policy is supplied out of band."""

    model_config = ConfigDict(extra="forbid")

    task: _Text
    context_refs: tuple[_Identifier, ...] = ()


class AgentBackendConfig(AgentContract):
    backend_id: _Identifier
    backend_version: _Identifier
    runtime_ref: _Identifier | None = None
    state_ref: _Identifier | None = None
    credential_ref: _Identifier | None = None
    options: AgentJsonObject = Field(default_factory=dict)


class AgentTaskExecution(AgentContract):
    task_id: _Identifier
    attempt_id: _Identifier
    request: AgentTaskRequest
    tools: tuple[AgentToolDefinition, ...] = ()
    workspace_ref: _Identifier | None = None
    native_tools: tuple[_Identifier, ...] | None = None
    """Backend built-in tools the profile allows; ``None`` keeps the backend default."""
    tool_gate: StrictBool = False
    """Every built-in tool call must pass the host's ``check_native_tool`` first."""
