"""Typed streaming event payloads and event envelopes for the Agent SDK."""

from __future__ import annotations

from collections.abc import Mapping
from enum import Enum
from typing import Annotated, Literal, Union

from pydantic import StringConstraints, model_validator

from sdk.agent.tasks import (
    AgentArtifact,
    AgentHostToolCall,
    AgentHostToolResult,
    AgentInputAnswer,
    AgentInputRequest,
    AgentTaskCompletion,
    AgentUsage,
)
from sdk.agent.types import (
    AGENT_EVENT_SCHEMA_VERSION,
    AgentContract,
    AgentTaskStatus,
    _Identifier,
    _NonNegativeInt,
    _PositiveInt,
    _Timestamp,
)


class AgentStatusPayload(AgentContract):
    status: AgentTaskStatus
    message: str = ""


class AgentMessageDelta(AgentContract):
    message_id: _Identifier
    delta: str


class AgentMessageCompleted(AgentContract):
    message_id: _Identifier
    text: str


class AgentToolStarted(AgentContract):
    call: AgentHostToolCall


class AgentToolCompleted(AgentContract):
    result: AgentHostToolResult


class AgentActivityUpdated(AgentContract):
    """Observable backend progress, separate from host tool authorization/effects."""

    activity_id: _Identifier
    kind: Literal["runtime", "model", "tool"]
    name: Annotated[str, StringConstraints(strict=True, min_length=1, max_length=128)]
    status: Literal["running", "succeeded", "failed"]
    target: Annotated[str, StringConstraints(strict=True, max_length=512)] = ""
    operation_id: _Identifier | None = None
    """A confirmed native operation with the same ID as its optional permission checks."""


class AgentInputResolved(AgentContract):
    answer: AgentInputAnswer


class AgentInputExpired(AgentContract):
    """Nobody answered in time; the task went on without the answer."""

    input_request_id: _Identifier


class AgentArtifactCreated(AgentContract):
    artifact: AgentArtifact


class AgentEventType(str, Enum):
    TASK_STATUS = "task.status"
    MESSAGE_DELTA = "message.delta"
    MESSAGE_COMPLETED = "message.completed"
    THINKING_DELTA = "thinking.delta"
    TOOL_STARTED = "tool.started"
    TOOL_COMPLETED = "tool.completed"
    ACTIVITY_UPDATED = "activity.updated"
    INPUT_REQUESTED = "input.requested"
    INPUT_RESOLVED = "input.resolved"
    INPUT_EXPIRED = "input.expired"
    ARTIFACT_CREATED = "artifact.created"
    USAGE_UPDATED = "usage.updated"
    TASK_COMPLETED = "task.completed"


AgentEventPayload = Union[
    AgentStatusPayload,
    AgentMessageDelta,
    AgentMessageCompleted,
    AgentToolStarted,
    AgentToolCompleted,
    AgentActivityUpdated,
    AgentInputRequest,
    AgentInputResolved,
    AgentInputExpired,
    AgentArtifactCreated,
    AgentUsage,
    AgentTaskCompletion,
]

_EVENT_PAYLOAD_TYPES: dict[AgentEventType, type[AgentContract]] = {
    AgentEventType.TASK_STATUS: AgentStatusPayload,
    AgentEventType.MESSAGE_DELTA: AgentMessageDelta,
    AgentEventType.MESSAGE_COMPLETED: AgentMessageCompleted,
    AgentEventType.THINKING_DELTA: AgentMessageDelta,
    AgentEventType.TOOL_STARTED: AgentToolStarted,
    AgentEventType.TOOL_COMPLETED: AgentToolCompleted,
    AgentEventType.ACTIVITY_UPDATED: AgentActivityUpdated,
    AgentEventType.INPUT_REQUESTED: AgentInputRequest,
    AgentEventType.INPUT_RESOLVED: AgentInputResolved,
    AgentEventType.INPUT_EXPIRED: AgentInputExpired,
    AgentEventType.ARTIFACT_CREATED: AgentArtifactCreated,
    AgentEventType.USAGE_UPDATED: AgentUsage,
    AgentEventType.TASK_COMPLETED: AgentTaskCompletion,
}


class _AgentEventBody(AgentContract):
    type: AgentEventType
    payload: AgentEventPayload

    @model_validator(mode="before")
    @classmethod
    def _parse_typed_payload(cls, value: object) -> object:
        if isinstance(value, Mapping):
            try:
                event_type = AgentEventType(value.get("type"))
            except (ValueError, TypeError):
                # A transport can skip an unknown type while advancing its
                # cursor; known-event validation must not silently accept it.
                return value
            payload = value.get("payload")
            payload_type = _EVENT_PAYLOAD_TYPES[event_type]
            if isinstance(payload, Mapping):
                return {**value, "payload": payload_type.model_validate(payload)}
            if not isinstance(payload, payload_type):
                raise ValueError(f"payload does not match {event_type.value}")
        return value


class AgentEvent(_AgentEventBody):
    """Persisted public event; event_seq is assigned by the host after commit."""

    schema_version: _PositiveInt = AGENT_EVENT_SCHEMA_VERSION
    task_id: _Identifier
    event_seq: _PositiveInt
    timestamp: _Timestamp


class AgentBackendEvent(_AgentEventBody):
    """Worker event; attempt_id/worker_seq are used for host-side deduplication."""

    attempt_id: _Identifier
    worker_seq: _PositiveInt
    timestamp: _Timestamp


class AgentEventPage(AgentContract):
    task_id: _Identifier
    events: tuple[AgentEvent, ...] = ()
    next_seq: _NonNegativeInt

    @model_validator(mode="after")
    def _check_cursor(self) -> AgentEventPage:
        previous = 0
        for event in self.events:
            if event.task_id != self.task_id or event.event_seq <= previous:
                raise ValueError("event page must contain one task in strictly increasing order")
            previous = event.event_seq
        if self.next_seq < previous:
            raise ValueError("event cursor cannot precede the last returned event")
        return self
