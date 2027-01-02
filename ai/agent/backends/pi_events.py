"""Maps one Pi attempt's native RPC records to Agent backend events."""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterator, Mapping
from datetime import datetime, timezone

from ai.agent.backends.pi_command import PI_BUILTIN_TOOLS
from core.agent.executor_quota import payment_refused, quota_fault
from core.agent.ipc import fault
from sdk.logging.redaction import SECRET_NAME, redact_text
from sdk.agent import (
    AgentActivityUpdated,
    AgentBackendEvent,
    AgentResult,
    AgentTaskCompletion,
    AgentUsage,
)

THINKING_PIECE = 80
"""Thinking is passed on in pieces of about this many characters, not per token."""
_OPEN_WORD = re.compile(r"[^\s\u3000-\u9fff\uff00-\uffef]*\Z")
_OPEN_SECRET = re.compile(
    rf"(?i)(?:\bBearer\s*|\b(?:api|{SECRET_NAME})\b\\*[\"']?\s*"
    r"(?:(?::|=|\bis\b)\s*"
    r"(?:\\+\"(?:(?!\\+\").)*\\*|\"(?:[^\"\\]|\\.)*\\?|'(?:[^'\\]|\\.)*\\?|[^\s,;\"'][^\s,;]*|))?)\Z",
    re.DOTALL,
)
"""The start of what ``redact_text`` matches, when the secret itself may still follow."""


class PiEventMapper:
    """Numbers events for one attempt and tracks the final message and usage."""

    def __init__(self, attempt_id: str, env: Mapping[str, str]) -> None:
        self.attempt_id = attempt_id
        self.env = env
        self.seq, self.message_id, self.summary, self.stop_reason = (
            0,
            uuid.uuid4().hex,
            "",
            None,
        )
        self.usage = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
        self.usage_seen = False
        self.counted_messages: set[tuple[str, str]] = set()
        self.provider_error = ""
        self.model_phase = "thinking"
        self.native_activities = {}
        self.runtime_activities = {}
        self.thinking = ""

    def event(self, kind, payload) -> AgentBackendEvent:
        self.seq += 1
        return AgentBackendEvent(
            attempt_id=self.attempt_id,
            worker_seq=self.seq,
            timestamp=datetime.now(timezone.utc),
            type=kind,
            payload=payload,
        )

    def _redacted(self, text: str) -> str:
        for key in ("SHINSEKAI_PI_API_KEY", "SHINSEKAI_PI_HOST_TOKEN"):
            secret = self.env.get(key, "")
            if secret:
                text = text.replace(secret, "<redacted>")
        return redact_text(text)

    def _think(self, text: str = "", *, done: bool = False) -> Iterator[AgentBackendEvent]:
        """Collect the model's thinking and pass it on in readable pieces."""
        self.thinking += text
        end = len(self.thinking)
        if not done:
            if end < THINKING_PIECE:
                return
            # An unfinished word waits, and so does "password:" until its value is here:
            # a secret split over two pieces would pass unredacted.
            end = _OPEN_WORD.search(self.thinking).start()
            while opened := _OPEN_SECRET.search(self.thinking[:end]):
                end = opened.start()
        piece, self.thinking = self.thinking[:end], self.thinking[end:]
        if piece:
            yield self.event(
                "thinking.delta",
                {"messageId": self.message_id, "delta": self._redacted(piece)},
            )

    def activity(self, activity_id, kind, name, status, target="") -> AgentBackendEvent:
        target = self._redacted(target)
        if len(target) > 512:
            target = target[:511] + "…"
        return self.event(
            "activity.updated",
            AgentActivityUpdated(
                activity_id=f"{self.attempt_id}:{activity_id}",
                kind=kind,
                name=name,
                status=status,
                target=target,
            ),
        )

    def map_record(self, record: dict) -> Iterator[AgentBackendEvent]:
        """Yield one record's events; the caller handles control records."""
        kind = record["type"]
        if (
            kind == "message_start"
            and record.get("message", {}).get("role") == "assistant"
        ):
            self.message_id = uuid.uuid4().hex
            self.model_phase = "thinking"
            yield self.activity(self.message_id, "model", self.model_phase, "running")
        elif kind == "message_update":
            update = record.get("assistantMessageEvent", {})
            if update.get("type") == "thinking_delta":
                yield from self._think(str(update.get("delta") or ""))
            elif update.get("type") == "thinking_end":
                yield from self._think(done=True)
            elif update.get("type") == "text_delta":
                yield from self._think(done=True)
                if self.model_phase != "responding":
                    self.model_phase = "responding"
                    yield self.activity(
                        self.message_id, "model", self.model_phase, "running"
                    )
                yield self.event(
                    "message.delta",
                    {"messageId": self.message_id, "delta": update["delta"]},
                )
        elif (
            kind == "message_end"
            and record.get("message", {}).get("role") == "assistant"
        ):
            yield from self._think(done=True)
            message = record["message"]
            self.summary = "".join(
                block["text"]
                for block in message.get("content", [])
                if block.get("type") == "text"
            )
            self.stop_reason = message.get("stopReason")
            self.provider_error = str(message.get("errorMessage", ""))
            yield self.activity(
                self.message_id,
                "model",
                self.model_phase,
                (
                    "failed"
                    if self.stop_reason in ("error", "aborted", "length")
                    else "succeeded"
                ),
            )
            yield self.event(
                "message.completed",
                {"messageId": self.message_id, "text": self.summary},
            )
            native_usage = message.get("usage")
            identifier = message.get("id")
            key = (
                ("native", identifier)
                if isinstance(identifier, str) and identifier else ("local", self.message_id)
            )
            if isinstance(native_usage, dict) and key not in self.counted_messages:
                values = [
                    native_usage.get(key) for key in ("input", "output", "totalTokens")
                ]
                if all(type(value) is int and value >= 0 for value in values):
                    self.counted_messages.add(key)
                    self.usage_seen = True
                    for key, value in zip(self.usage, values):
                        self.usage[key] += value
                    yield self.event("usage.updated", AgentUsage(**self.usage))
        elif (
            kind == "tool_execution_start"
            and record.get("toolName") in PI_BUILTIN_TOOLS
        ):
            call_id = record.get("toolCallId")
            if not isinstance(call_id, str) or not call_id.strip():
                return
            name = record["toolName"]
            args = record.get("args")
            args = args if isinstance(args, dict) else {}
            target = args.get(
                "command" if name in ("bash", "powershell") else "path", ""
            )
            target = target if isinstance(target, str) else ""
            self.native_activities[call_id] = (name, target)
            yield self.activity(f"tool:{call_id}", "tool", name, "running", target)
        elif kind == "tool_execution_end":
            binding = self.native_activities.pop(record.get("toolCallId"), None)
            if binding:
                name, target = binding
                yield self.activity(
                    f"tool:{record['toolCallId']}",
                    "tool",
                    name,
                    "failed" if record.get("isError") else "succeeded",
                    target,
                )
        elif kind in ("auto_retry_start", "compaction_start"):
            name = "retrying" if kind == "auto_retry_start" else "compacting"
            activity_id = uuid.uuid4().hex
            self.runtime_activities[name] = activity_id
            yield self.activity(activity_id, "runtime", name, "running")
        elif kind in ("auto_retry_end", "compaction_end"):
            name = "retrying" if kind == "auto_retry_end" else "compacting"
            activity_id = self.runtime_activities.pop(name, None)
            if activity_id:
                failed = (
                    not record.get("success")
                    if kind == "auto_retry_end"
                    else record.get("aborted") or "errorMessage" in record
                )
                yield self.activity(
                    activity_id,
                    "runtime",
                    name,
                    "failed" if failed else "succeeded",
                )

    def completion(self, model: Mapping) -> AgentTaskCompletion:
        """Settle the attempt from the last assistant message's stop reason."""
        result = AgentResult(
            summary=self.summary,
            data={
                "usage": self.usage if self.usage_seen else None,
                "stopReason": self.stop_reason,
            },
        )
        if self.stop_reason == "error":
            if payment_refused(self.provider_error):
                return AgentTaskCompletion(
                    status="failed", result=result,
                    error=quota_fault("Pi provider reported a billing or quota limit").error,
                )
            error_code = (
                "AUTH_REQUIRED"
                if any(
                    marker in self.provider_error.lower()
                    for marker in (
                        "401",
                        "403",
                        "api key",
                        "authentication",
                        "invalid_api_key",
                    )
                )
                else "BACKEND_UNAVAILABLE"
            )
            return AgentTaskCompletion(
                status="failed",
                result=result,
                error=fault(
                    error_code,
                    (
                        "Pi provider authentication failed"
                        if error_code == "AUTH_REQUIRED"
                        else "Pi provider execution failed"
                    ),
                ).error,
            )
        if self.stop_reason == "aborted":
            return AgentTaskCompletion(status="cancelled", result=result)
        if self.stop_reason == "stop":
            return AgentTaskCompletion(status="succeeded", result=result)
        if self.stop_reason == "length":
            return AgentTaskCompletion(
                status="failed",
                result=result,
                error=fault(
                    "LIMIT_EXCEEDED",
                    "Pi 模型单次输出达到 token 上限，回复被截断"
                    f"（maxTokens={model.get('maxTokens', 'unknown')}，包含思考内容）。"
                    "请提高输出上限或缩短本轮任务后继续；已执行的操作不会自动重试。",
                ).error,
            )
        raise fault(
            "PROTOCOL_MISMATCH", "Pi settled without a final assistant response"
        )
