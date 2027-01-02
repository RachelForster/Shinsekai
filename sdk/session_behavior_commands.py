"""Command contracts and idempotency tracking for plugin SessionBehaviors."""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Mapping
from dataclasses import dataclass, field
import threading
from typing import TYPE_CHECKING, Any

from sdk.exception.types import AppError

if TYPE_CHECKING:
    from sdk.session_behavior import CommandResolution


@dataclass(frozen=True)
class BehaviorCommand:
    """Validated ``behavior-command`` payload with optimistic concurrency metadata."""

    command_id: str
    action: str
    expected_state_version: int
    payload: dict[str, Any] = field(default_factory=dict)


def parse_behavior_command(raw_payload: object) -> BehaviorCommand:
    """Parse and validate a raw ``behavior-command`` dictionary."""
    if not isinstance(raw_payload, Mapping):
        raise AppError(
            "behavior.command.invalid_payload",
            fallback_message="Behavior command payload must be an object.",
            http_status=400,
        )
    command_id = str(raw_payload.get("commandId") or "").strip()
    action = str(raw_payload.get("action") or "").strip()
    expected = raw_payload.get("expectedStateVersion")
    if not command_id:
        raise AppError(
            "behavior.command.missing_command_id",
            fallback_message="Behavior command requires a non-empty commandId.",
            http_status=400,
        )
    if not action:
        raise AppError(
            "behavior.command.missing_action",
            fallback_message="Behavior command requires a non-empty action.",
            http_status=400,
        )
    if isinstance(expected, bool) or not isinstance(expected, int) or expected < 0:
        raise AppError(
            "behavior.command.invalid_version",
            fallback_message="expectedStateVersion must be a non-negative integer.",
            http_status=400,
        )
    inner_payload = raw_payload.get("payload")
    payload_dict = dict(inner_payload) if isinstance(inner_payload, Mapping) else {}
    return BehaviorCommand(
        command_id=command_id,
        action=action,
        expected_state_version=expected,
        payload=payload_dict,
    )


class CommandIdempotencyCache:
    """Bounded FIFO/LRU idempotency cache keyed by ``(branch_id, command_id)``."""

    def __init__(self, *, max_entries: int = 128) -> None:
        self._max_entries = max(1, int(max_entries))
        self._entries: OrderedDict[tuple[str, str], CommandResolution] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, branch_id: str, command_id: str) -> CommandResolution | None:
        key = (str(branch_id or "main"), str(command_id or ""))
        with self._lock:
            hit = self._entries.get(key)
            if hit is not None:
                self._entries.move_to_end(key)
            return hit

    def record(
        self, branch_id: str, command_id: str, resolution: CommandResolution
    ) -> None:
        key = (str(branch_id or "main"), str(command_id or ""))
        with self._lock:
            self._entries[key] = resolution
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear_branch(self, branch_id: str | None = None) -> None:
        with self._lock:
            if branch_id is None:
                self._entries.clear()
                return
            target = str(branch_id)
            for key in [k for k in self._entries if k[0] == target]:
                del self._entries[key]


__all__ = [
    "BehaviorCommand",
    "CommandIdempotencyCache",
    "parse_behavior_command",
]
