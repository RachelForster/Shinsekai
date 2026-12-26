"""Turns what an installed coding agent reports into one attempt's Agent backend events.

The adapters say what happened (a message grows, a tool starts, tokens were used);
this numbers the events, keeps the final answer and redacts secrets, the same way
``PiEventMapper`` does for Pi, so the work window shows every executor alike.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Iterator
from datetime import datetime, timezone

from ai.agent.backends.pi_events import THINKING_PIECE, _OPEN_SECRET, _OPEN_WORD
from core.agent.ipc import fault
from sdk.agent import (
    AgentActivityUpdated,
    AgentBackendEvent,
    AgentError,
    AgentResult,
    AgentTaskCompletion,
    AgentUsage,
)
from sdk.logging.redaction import redact_text

TARGET_LIMIT = 512


class ExternalEvents:
    """Event numbering, thinking pieces, the answer text and usage for one attempt."""

    def __init__(self, attempt_id: str, secrets: Iterable[str] = ()) -> None:
        self.attempt_id = attempt_id
        self.secrets = tuple(secret for secret in secrets if secret)
        self.seq = 0
        self.message_id = uuid.uuid4().hex
        self.phase: str | None = None
        self.thinking = ""
        self.text = ""
        self.summary = ""
        self.usage = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
        self.usage_seen = False
        self.cost: float | None = None
        self.tools: dict[str, tuple[str, str]] = {}

    # ----- basics ------------------------------------------------------------

    def event(self, kind: str, payload) -> AgentBackendEvent:
        self.seq += 1
        return AgentBackendEvent(
            attempt_id=self.attempt_id,
            worker_seq=self.seq,
            timestamp=datetime.now(timezone.utc),
            type=kind,
            payload=payload,
        )

    def redacted(self, text: str) -> str:
        for secret in self.secrets:
            text = text.replace(secret, "<redacted>")
        return redact_text(text)

    def activity(
        self, activity_id: str, kind: str, name: str, status: str, target: str = "",
        *, operation_id: str | None = None,
    ) -> AgentBackendEvent:
        target = self.redacted(target)
        if len(target) > TARGET_LIMIT:
            target = target[: TARGET_LIMIT - 1] + "…"
        return self.event(
            "activity.updated",
            AgentActivityUpdated(
                activity_id=f"{self.attempt_id}:{activity_id}",
                kind=kind,
                name=name[:128] or "tool",
                status=status,
                target=target,
                operation_id=operation_id,
            ),
        )

    # ----- the model's turn --------------------------------------------------

    def begin_message(self) -> Iterator[AgentBackendEvent]:
        """A new answer starts; the previous one must have ended."""
        yield from self.end_message()
        self.message_id = uuid.uuid4().hex
        self.phase = "thinking"
        yield self.activity(self.message_id, "model", "thinking", "running")

    def think(self, text: str = "", *, done: bool = False) -> Iterator[AgentBackendEvent]:
        """Collect thinking and pass it on in readable pieces, never splitting a secret."""
        if self.phase is None and text:
            yield from self.begin_message()
        self.thinking += text
        end = len(self.thinking)
        if not done:
            if end < THINKING_PIECE:
                return
            end = _OPEN_WORD.search(self.thinking).start()
            while opened := _OPEN_SECRET.search(self.thinking[:end]):
                end = opened.start()
        piece, self.thinking = self.thinking[:end], self.thinking[end:]
        if piece:
            yield self.event(
                "thinking.delta", {"messageId": self.message_id, "delta": self.redacted(piece)}
            )

    def say(self, delta: str) -> Iterator[AgentBackendEvent]:
        """Part of the answer the user reads."""
        if not delta:
            return
        if self.phase is None:
            yield from self.begin_message()
        yield from self.think(done=True)
        if self.phase != "responding":
            self.phase = "responding"
            yield self.activity(self.message_id, "model", "responding", "running")
        self.text += delta
        yield self.event("message.delta", {"messageId": self.message_id, "delta": delta})

    def end_message(self, text: str | None = None, *, failed: bool = False) -> Iterator[AgentBackendEvent]:
        """Close the open answer; ``text`` replaces what was streamed when the agent gives it whole."""
        if self.phase is None and not text:
            return
        if self.phase is None:
            yield from self.say(text or "")
        yield from self.think(done=True)
        final = self.text if text is None else text
        yield self.activity(self.message_id, "model", self.phase or "responding", "failed" if failed else "succeeded")
        if final:
            self.summary = final
            yield self.event("message.completed", {"messageId": self.message_id, "text": final})
        self.phase, self.text = None, ""

    # ----- tools, runtime, usage ---------------------------------------------

    def tool_started(self, call_id: str, name: str, target: str = "") -> Iterator[AgentBackendEvent]:
        yield from self.end_message()
        self.tools[call_id] = (name, target)
        yield self.activity(f"tool:{call_id}", "tool", name, "running", target)

    def tool_finished(
        self, call_id: str, *, failed: bool = False, report_operation: bool = False,
    ) -> Iterator[AgentBackendEvent]:
        started = self.tools.pop(call_id, None)
        if started is not None:
            name, target = started
            yield self.activity(
                f"tool:{call_id}", "tool", name, "failed" if failed else "succeeded", target,
                operation_id=call_id if report_operation and not failed and call_id.strip() else None,
            )

    def runtime(self, activity_id: str, name: str, status: str) -> AgentBackendEvent:
        return self.activity(activity_id, "runtime", name, status)

    def add_usage(self, input_tokens: int = 0, output_tokens: int = 0) -> AgentBackendEvent:
        self.usage_seen = True
        self.usage["input_tokens"] += max(0, int(input_tokens or 0))
        self.usage["output_tokens"] += max(0, int(output_tokens or 0))
        self.usage["total_tokens"] = self.usage["input_tokens"] + self.usage["output_tokens"]
        return self.event("usage.updated", AgentUsage(**self.usage))

    def set_usage(self, input_tokens: int, output_tokens: int, cost_usd: float | None = None) -> AgentBackendEvent:
        """The agent's own running total for this task."""
        self.usage_seen = True
        self.usage = {
            "input_tokens": max(0, int(input_tokens or 0)),
            "output_tokens": max(0, int(output_tokens or 0)),
            "total_tokens": max(0, int(input_tokens or 0)) + max(0, int(output_tokens or 0)),
        }
        if cost_usd is not None and cost_usd >= 0:
            self.cost = float(cost_usd)
            return self.event("usage.updated", AgentUsage(**self.usage, cost=self.cost, currency="USD"))
        return self.event("usage.updated", AgentUsage(**self.usage))

    # ----- the end -----------------------------------------------------------

    def finish(self) -> Iterator[AgentBackendEvent]:
        """Close what is still open before the completion is reported."""
        yield from self.end_message()
        for call_id in list(self.tools):
            yield from self.tool_finished(call_id, failed=True)

    def completion(self, status: str = "succeeded", *, error: AgentError | None = None, stop_reason: str = "") -> AgentTaskCompletion:
        result = AgentResult(
            summary=self.summary,
            data={"usage": self.usage if self.usage_seen else None, "stopReason": stop_reason or None},
        )
        if status == "succeeded":
            return AgentTaskCompletion(status="succeeded", result=result)
        if status == "cancelled":
            return AgentTaskCompletion(status="cancelled", result=result)
        return AgentTaskCompletion(
            status=status,
            result=result,
            error=error or fault("BACKEND_UNAVAILABLE", "The coding agent stopped without finishing").error,
        )


__all__ = ["ExternalEvents"]
