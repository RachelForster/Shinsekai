"""Session, task, tool, artifact, and delegation DTO contracts for the Agent SDK."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    ConfigDict,
    Field,
    JsonValue,
    StrictBool,
    StringConstraints,
    model_validator,
)

from sdk.agent.types import (
    AgentContext,
    AgentContract,
    AgentError,
    AgentInput,
    AgentJsonObject,
    AgentLimits,
    AgentOrigin,
    AgentTaskStatus,
    AgentTextContext,
    _Identifier,
    _NonNegativeInt,
    _not_blank,
    _Text,
    _Timestamp,
)

AGENT_CONTEXT_USER_UTTERANCE = "chat:user_utterance"
"""Host-attached delegation context: the user's last words, verbatim."""
AGENT_CONTEXT_RECENT_DIALOGUE = "chat:recent_dialogue"
"""Host-attached delegation context: the latest lines of the conversation."""
DELEGATION_CONTEXT_SOURCES = frozenset(
    {AGENT_CONTEXT_USER_UTTERANCE, AGENT_CONTEXT_RECENT_DIALOGUE}
)
AGENT_REFUSAL_CONFIGURATION = "configuration_changed"
"""``details.reason`` of a refused job: the new model settings wait to be applied."""
AGENT_REFUSAL_QUEUE_PAUSED = "queue_paused"
"""``details.reason`` of a refused job: jobs left from the last run wait for the user."""
MAX_DELEGATION_CONTEXTS = 4


MAX_DELEGATION_CONTEXT_CHARS = 8000


def _bounded_text(limit: int):
    return Annotated[
        str,
        StringConstraints(strict=True, min_length=1, max_length=limit),
        AfterValidator(_not_blank),
    ]


_DelegatedTaskText = _bounded_text(4000)
_HostKey = _bounded_text(200)


class AgentSessionRequest(AgentContract):
    model_config = ConfigDict(extra="forbid")

    backend_id: _Identifier
    profile_id: _Identifier
    model_ref: _Identifier
    executor_id: _Identifier | None = None
    project_dir: _Identifier | None = None


class AgentSessionConfig(AgentContract):
    """Resolved configuration snapshot supplied to the worker by the host."""

    session_id: _Identifier
    backend_id: _Identifier
    backend_version: _Identifier
    profile_id: _Identifier
    model_ref: _Identifier
    system_policy_ref: _Identifier
    skill_refs: tuple[_Identifier, ...] = ()
    executor_id: _Identifier | None = None
    executor_ref: _Identifier | None = None
    """Host-pinned installation identity, independent of the provider's model."""
    project_dir: _Identifier | None = None
    project_identity: _Identifier | None = None
    """The host binds an authorized directory to its current filesystem identity."""
    executor_model: _bounded_text(300) | None = None
    reasoning_effort: _bounded_text(80) | None = None
    """A verified choice pinned for the lifetime of this execution session."""
    require_resume: StrictBool = Field(default=False, exclude=True)
    """Transient instruction for session.open. Never part of a binding snapshot."""

    def to_wire(self) -> dict:
        data = super().to_wire()
        # Existing binding.json snapshots predate these two optional fields.
        for key in ("executorId", "executorRef", "projectDir", "projectIdentity",
                    "executorModel", "reasoningEffort"):
            if data[key] is None:
                del data[key]
        return data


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
    continue_from: _HostKey | None = None

    def to_wire(self) -> dict:
        data = super().to_wire()
        if self.continue_from is None:
            data.pop("continueFrom")
        return data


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
    """One report owed to the role chat that started a task.

    ``result``: the task ended (``completion``). ``question``: the task asks the
    user something in words (``input_request``). ``confirmation``: an approval
    waits on the task card; the role may only remind the user of it. Receipt is
    keyed by ``delivery_id``; the three kinds of one task never replace each other.
    """

    delivery_id: _Identifier
    task_id: _Identifier
    origin: AgentOrigin
    kind: Literal["result", "question", "confirmation"] = "result"
    completion: AgentTaskCompletion | None = None
    input_request: AgentInputRequest | None = None
    request_text: str = ""
    """The task as it was requested, for wording the report."""
    root_task_id: _Identifier | None = None
    """First task of the handoff chain (the ID the role was given)."""
    created_at: _Timestamp | None = None
    """When the host recorded the delivery; the chat can measure how long it waited."""

    @model_validator(mode="after")
    def _check_delivery(self) -> AgentDelivery:
        if self.origin.kind != "roleplay":
            raise ValueError("roleplay deliveries require a roleplay origin")
        if self.kind == "result":
            if self.completion is None or self.input_request is not None:
                raise ValueError("a result delivery carries only the completion")
        elif (
            self.input_request is None
            or self.completion is not None
            or self.input_request.kind != self.kind
        ):
            raise ValueError("a question or confirmation delivery carries its input request")
        return self


class AgentDelegationRequest(AgentContract):
    """Role-model arguments plus context the chat host attached; never identity or policy.

    ``task`` and ``effort`` come from the role model. ``request_id``,
    ``source_turn_id`` and ``context`` are filled in by the chat host from its
    own records (the user's last words and the recent dialogue), not from model
    arguments. The bridge derives the origin from the chat's credential.
    """

    model_config = ConfigDict(extra="forbid")

    task: _DelegatedTaskText
    effort: Literal["light", "heavy"] = "heavy"
    executor: Literal["builtin", "claude", "codex", "antigravity", "cursor", "dsh"] | None = None
    """Who does the job; ``None`` is the user's default executor."""
    requires: Literal["app_tools", "native_checks"] | None = None
    """An additional capability the job needs. Never grants a permission."""
    continue_from: _HostKey | None = None
    """The previous task id in this chat. Never a provider's conversation id."""
    project_dir: _bounded_text(4096) | None = None
    """Select one exact directory the user already authorized in settings."""
    context_refs: tuple[_Identifier, ...] = ()
    request_id: _HostKey | None = None
    """Idempotency key; a transport retry reuses it."""
    source_turn_id: _HostKey | None = None
    context: tuple[AgentTextContext, ...] = ()

    @model_validator(mode="after")
    def _check_context(self) -> AgentDelegationRequest:
        if len(self.context) > MAX_DELEGATION_CONTEXTS:
            raise ValueError("too many delegation context entries")
        for entry in self.context:
            if entry.source not in DELEGATION_CONTEXT_SOURCES:
                raise ValueError("delegation context must come from the chat host")
            if len(entry.text) > MAX_DELEGATION_CONTEXT_CHARS:
                raise ValueError("delegation context entry is too long")
        return self


class AgentDelegatedTask(AgentContract):
    """A role-delegated job as its chat sees it: the latest task of its handoff chain."""

    task: AgentTask
    pending_input: AgentInputRequest | None = None
    """The input request the task waits on now, if any."""


class AgentDelegatedTaskPage(AgentContract):
    tasks: tuple[AgentDelegatedTask, ...] = ()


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
