"""Value types shared by the chat turn service and the pipeline stages."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
import threading
from typing import Any

from sdk.messages import USER_INPUT_SOURCE

BatchItem = tuple[str, list[dict[str, Any]]]
"""One buffered user fragment: its text and its attachment payloads."""


@dataclass(frozen=True)
class ChatTurnOptions:
    """Runtime policy for new user turns."""

    interrupt_enabled: bool = True
    batch_enabled: bool = False
    batch_idle_seconds: float = 5.0
    batch_separator: str = "\n---\n"


@dataclass(frozen=True)
class BatchState:
    """Presentation-neutral snapshot of pending batch input."""

    enabled: bool
    pending_count: int
    pending_messages: tuple[str, ...]
    remaining_seconds: int | None
    scheduled: bool
    typing: bool


@dataclass(frozen=True)
class TurnHandle:
    """Cancellation identity captured by each pipeline stage.

    ``source`` and ``expires_at`` travel with the turn so the presentation stage
    can check optional chatter once more right before its first output;
    ``presented`` records that it passed that check.
    """

    id: int
    cancelled: threading.Event = field(compare=False, repr=False)
    generation_complete: threading.Event = field(compare=False, repr=False)
    source: str = field(default=USER_INPUT_SOURCE, compare=False)
    expires_at: float | None = field(default=None, compare=False)
    presented: threading.Event = field(default_factory=threading.Event, compare=False, repr=False)
    discarded: threading.Event = field(default_factory=threading.Event, compare=False, repr=False)

    def is_cancelled(self) -> bool:
        return self.cancelled.is_set()

    def is_discarded(self) -> bool:
        """Dropped by the scheduler before anything of it was shown or heard."""
        return self.discarded.is_set()


def combine_batch(batch: Sequence[BatchItem], separator: str) -> tuple[str, list[dict[str, Any]]]:
    """Join buffered fragments into one user turn: texts by ``separator``, attachments in order."""
    text = separator.join(item_text for item_text, _attachments in batch if item_text)
    attachments = [attachment for _text, items in batch for attachment in items]
    return text, attachments


def describe_batch(batch: Sequence[BatchItem]) -> tuple[str, ...]:
    """One preview per fragment; an attachment-only fragment is named by its files."""
    return tuple(
        text
        or " ".join(
            f"[{attachment.get('kind', 'file')}: {attachment.get('name', 'attachment')}]"
            for attachment in attachments
        )
        for text, attachments in batch
    )


__all__ = [
    "BatchItem",
    "BatchState",
    "ChatTurnOptions",
    "TurnHandle",
    "combine_batch",
    "describe_batch",
]
