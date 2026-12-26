"""Core value types, provenance, and shared constraints for the Agent SDK."""

from __future__ import annotations

from datetime import timezone
from enum import Enum
from typing import Annotated, Literal, Union

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StrictBool,
    StringConstraints,
    model_validator,
)

AGENT_PROTOCOL_VERSION = "1.0"
AGENT_EVENT_SCHEMA_VERSION = 1


def _camel_case(name: str) -> str:
    first, *rest = name.split("_")
    return first + "".join(part.capitalize() for part in rest)


def _not_blank(value: str) -> str:
    if not value.strip():
        raise ValueError("value must not be blank")
    return value


_Identifier = Annotated[
    str, StringConstraints(strict=True, min_length=1), AfterValidator(_not_blank)
]
_Text = Annotated[str, StringConstraints(strict=True), AfterValidator(_not_blank)]
_NonNegativeInt = Annotated[int, Field(strict=True, ge=0)]
_PositiveInt = Annotated[int, Field(strict=True, gt=0)]
_Timestamp = Annotated[
    AwareDatetime, AfterValidator(lambda value: value.astimezone(timezone.utc))
]
AgentJsonObject = dict[str, JsonValue]


class AgentContract(BaseModel):
    """JSON DTO; unknown response fields are ignored for minor-version growth.

    Freezing prevents field reassignment, not mutation inside arbitrary JSON
    data. Hosts must take a deep snapshot before enqueueing a request.
    """

    model_config = ConfigDict(
        alias_generator=_camel_case,
        populate_by_name=True,
        extra="ignore",
        frozen=True,
        allow_inf_nan=False,
    )

    def to_wire(self) -> dict[str, JsonValue]:
        """Return JSON-compatible camelCase data, preserving unknown/null usage."""
        return self.model_dump(mode="json", by_alias=True)


class AgentTaskStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    WAITING_INPUT = "waiting_input"
    CANCELLING = "cancelling"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"
    INTERRUPTED = "interrupted"

    @property
    def is_terminal(self) -> bool:
        return self in {
            self.SUCCEEDED, self.FAILED, self.CANCELLED, self.INTERRUPTED
        }


class AgentErrorCode(str, Enum):
    BACKEND_UNAVAILABLE = "BACKEND_UNAVAILABLE"
    CAPABILITY_UNSUPPORTED = "CAPABILITY_UNSUPPORTED"
    AUTH_REQUIRED = "AUTH_REQUIRED"
    INVALID_REQUEST = "INVALID_REQUEST"
    SESSION_BUSY = "SESSION_BUSY"
    SESSION_BACKEND_MISMATCH = "SESSION_BACKEND_MISMATCH"
    SESSION_RESUME_UNAVAILABLE = "SESSION_RESUME_UNAVAILABLE"
    IDEMPOTENCY_CONFLICT = "IDEMPOTENCY_CONFLICT"
    TOOL_DENIED = "TOOL_DENIED"
    INPUT_EXPIRED = "INPUT_EXPIRED"
    LIMIT_EXCEEDED = "LIMIT_EXCEEDED"
    WORKER_LOST = "WORKER_LOST"
    PROTOCOL_MISMATCH = "PROTOCOL_MISMATCH"
    CONFIRMATION_REQUIRED = "CONFIRMATION_REQUIRED"
    """Only the real user can answer this request, on the task card."""
    INPUT_STALE = "INPUT_STALE"
    """The answer names a question the task no longer waits on."""


class AgentError(AgentContract):
    """Portable error. Unknown future error codes remain readable strings."""

    code: _Identifier
    message: _Text
    retryable: StrictBool = False
    details: AgentJsonObject = Field(default_factory=dict)


class AgentRequestError(RuntimeError):
    """Short API request failed; an accepted task fails through its snapshot."""

    def __init__(self, error: AgentError) -> None:
        self.error = error
        super().__init__(error.message)


class AgentBackendCapabilities(AgentContract):
    host_tools: StrictBool = False
    host_tool_names: tuple[_Identifier, ...] | None = None
    """None allows the host's profile set. A tuple limits it to named tools."""
    native_permission_scope: _Identifier | None = None
    cost_reporting: StrictBool = False
    tool_policy_enforcement: StrictBool = False
    streaming_text: StrictBool = False
    native_session_resume: StrictBool = False
    interactive_input: StrictBool = False
    structured_output: StrictBool = False
    usage_reporting: StrictBool = False
    activity_reporting: StrictBool = False
    token_limit: StrictBool = False


class AgentBackendDescriptor(AgentContract):
    """Backend IDs are open identifiers, not a closed list of provider names."""

    backend_id: _Identifier
    executor_id: _Identifier | None = None
    version: _Identifier
    capabilities: AgentBackendCapabilities = Field(default_factory=AgentBackendCapabilities)
    availability: Literal["ready", "not_installed", "unavailable"] = "unavailable"
    unavailable_reason: str = ""


class AgentOrigin(AgentContract):
    """Trusted provenance assembled by the host, never role-model arguments."""

    kind: Literal["user", "roleplay", "plugin"]
    caller_id: _Identifier
    conversation_id: _Identifier | None = None
    branch_id: _Identifier | None = None
    chat_instance_id: _Identifier | None = None
    source_turn_id: _Identifier | None = None
    context_epoch: _NonNegativeInt | None = None

    @model_validator(mode="after")
    def _require_roleplay_origin(self) -> AgentOrigin:
        if self.kind == "roleplay" and any(
            value is None
            for value in (
                self.conversation_id, self.branch_id, self.chat_instance_id,
                self.source_turn_id, self.context_epoch,
            )
        ):
            raise ValueError("roleplay origin requires the complete chat/branch/turn binding")
        return self


class AgentTextContext(AgentContract):
    kind: Literal["text"] = "text"
    text: _Text
    source: _Identifier
    purpose: str = ""


class AgentResourceContext(AgentContract):
    kind: Literal["resourceRef"] = "resourceRef"
    ref: _Identifier
    source: _Identifier
    purpose: str = ""


class AgentArtifactContext(AgentContract):
    kind: Literal["artifactRef"] = "artifactRef"
    ref: _Identifier
    source: _Identifier
    purpose: str = ""


AgentContext = Annotated[
    Union[AgentTextContext, AgentResourceContext, AgentArtifactContext],
    Field(discriminator="kind"),
]


class AgentLimits(AgentContract):
    """Host-selected bounds; None means no bound of that kind was requested."""

    wall_time_ms: _PositiveInt | None = None
    max_tool_calls: _PositiveInt | None = None
    max_tokens: _PositiveInt | None = None


class AgentInput(AgentContract):
    text: _Text
