"""Scheduling policy for chat turns: priority, expiry and do-not-disturb.

Pure data and functions. :class:`core.messaging.chat_turn_service.ChatTurnService`
applies them under its own lock. Every time is in monotonic seconds taken from the
caller's clock, so tests can drive the policy with a fake clock.

User input is never scheduled here: it always interrupts or batches as before.
Host-initiated turns wait until the pipeline is idle and are then taken one at a
time, highest priority first, earliest first within a priority.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from enum import IntEnum
from types import MappingProxyType
from typing import Any

from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import (
    AGENT_QUESTION_SOURCE,
    AGENT_REPORT_SOURCE,
    PLUGIN_PROMPT_SOURCE,
    USER_INPUT_SOURCE,
)

PERCEPTION_TTL_SEC = 20.0
"""A screen comment older than this describes a picture the user no longer sees."""

PROACTIVE_TTL_SEC = 60.0
"""Idle chatter (plugin prompts) older than this is dropped instead of spoken late."""


class TurnPriority(IntEnum):
    """Higher values are delivered first."""

    PROACTIVE = 10
    PERCEPTION = 20
    AGENT_REPORT = 30
    AGENT_QUESTION = 40
    USER = 50


SOURCE_PRIORITY: Mapping[str, TurnPriority] = MappingProxyType(
    {
        USER_INPUT_SOURCE: TurnPriority.USER,
        AGENT_QUESTION_SOURCE: TurnPriority.AGENT_QUESTION,
        AGENT_REPORT_SOURCE: TurnPriority.AGENT_REPORT,
        PERCEPTION_SOURCE: TurnPriority.PERCEPTION,
        PLUGIN_PROMPT_SOURCE: TurnPriority.PROACTIVE,
    }
)
"""Sources missing here (custom plugin sources) rank with proactive prompts."""

DEFAULT_TTL_SEC: Mapping[str, float] = MappingProxyType(
    {
        PERCEPTION_SOURCE: PERCEPTION_TTL_SEC,
        PLUGIN_PROMPT_SOURCE: PROACTIVE_TTL_SEC,
    }
)
"""Sources missing here (user input, task reports and questions) never expire."""

QUIET_SENSITIVE_SOURCES: frozenset[str] = frozenset({PERCEPTION_SOURCE, PLUGIN_PROMPT_SOURCE})
"""Optional chatter: dropped (never postponed) under do-not-disturb, checked again
right before its first visible output, and allowed to end in silence."""


def normalize_source(source: object) -> str:
    return str(source or USER_INPUT_SOURCE).strip() or USER_INPUT_SOURCE


def priority_of(source: object) -> TurnPriority:
    return SOURCE_PRIORITY.get(normalize_source(source), TurnPriority.PROACTIVE)


def is_quiet_sensitive(source: object) -> bool:
    return normalize_source(source) in QUIET_SENSITIVE_SOURCES


def expiry_for(source: object, *, now: float, ttl_sec: float | None = None) -> float | None:
    """Deadline for a turn submitted at ``now``; ``ttl_sec`` overrides the source default."""
    normalized = normalize_source(source)
    if normalized == USER_INPUT_SOURCE:
        return None
    ttl = DEFAULT_TTL_SEC.get(normalized) if ttl_sec is None else ttl_sec
    if ttl is None:
        return None
    return now + max(0.0, float(ttl))


def quiet_active(quiet_until: float | None, *, now: float) -> bool:
    return quiet_until is not None and now < quiet_until


def admits(
    source: object,
    expires_at: float | None,
    *,
    now: float,
    quiet_until: float | None,
) -> bool:
    """One checkpoint: is a turn of ``source`` still worth delivering at ``now``?

    User input always passes. Any other turn fails once it has expired, and
    optional chatter also fails while do-not-disturb is on.
    """
    if normalize_source(source) == USER_INPUT_SOURCE:
        return True
    if expires_at is not None and now >= expires_at:
        return False
    return not (quiet_active(quiet_until, now=now) and is_quiet_sensitive(source))


@dataclass(frozen=True, kw_only=True)
class PendingTurn:
    """A host-initiated turn waiting for the pipeline to become idle."""

    text: str
    attachments: tuple[Mapping[str, Any], ...] = field(default=(), compare=False)
    source: str
    created_at: float
    expires_at: float | None = None
    dedupe_key: str | None = None

    @property
    def priority(self) -> TurnPriority:
        return priority_of(self.source)

    def admitted(self, *, now: float, quiet_until: float | None) -> bool:
        return admits(self.source, self.expires_at, now=now, quiet_until=quiet_until)


def enqueue(pending: Sequence[PendingTurn], turn: PendingTurn) -> list[PendingTurn]:
    """Append ``turn``; a waiting turn with the same ``dedupe_key`` is replaced by it."""
    key = turn.dedupe_key
    kept = [item for item in pending if key is None or item.dedupe_key != key]
    kept.append(turn)
    return kept


def drop_unadmitted(
    pending: Sequence[PendingTurn],
    *,
    now: float,
    quiet_until: float | None,
) -> list[PendingTurn]:
    """Forget expired turns, and optional chatter while do-not-disturb is on."""
    return [item for item in pending if item.admitted(now=now, quiet_until=quiet_until)]


def select_next(
    pending: Sequence[PendingTurn],
    *,
    now: float,
    quiet_until: float | None,
) -> PendingTurn | None:
    """The admissible turn with the highest priority; the earliest one among equals.

    ``pending`` is in arrival order, which breaks ties even when a fake clock
    gives several turns the same ``created_at``.
    """
    best: PendingTurn | None = None
    for item in pending:
        if not item.admitted(now=now, quiet_until=quiet_until):
            continue
        if best is None or item.priority > best.priority:
            best = item
    return best


def take_next(
    pending: Sequence[PendingTurn],
    *,
    now: float,
    quiet_until: float | None,
) -> tuple[PendingTurn | None, list[PendingTurn]]:
    """Pop :func:`select_next` and return it with what is left after dropping stale turns."""
    remaining = drop_unadmitted(pending, now=now, quiet_until=quiet_until)
    chosen = select_next(remaining, now=now, quiet_until=quiet_until)
    if chosen is not None:
        remaining = [item for item in remaining if item is not chosen]
    return chosen, remaining


__all__ = [
    "DEFAULT_TTL_SEC",
    "PERCEPTION_TTL_SEC",
    "PROACTIVE_TTL_SEC",
    "PendingTurn",
    "QUIET_SENSITIVE_SOURCES",
    "SOURCE_PRIORITY",
    "TurnPriority",
    "admits",
    "drop_unadmitted",
    "enqueue",
    "expiry_for",
    "is_quiet_sensitive",
    "normalize_source",
    "priority_of",
    "quiet_active",
    "select_next",
    "take_next",
]
