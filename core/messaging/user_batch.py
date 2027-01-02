"""The user's buffered fragments in batch mode and the timer that sends them as one turn."""

from __future__ import annotations

from collections.abc import Callable
import math
import threading
import time
from typing import Any

from core.messaging.chat_turn_types import BatchItem, BatchState, combine_batch, describe_batch


class UserBatch:
    """Fragments waiting to go out together, the typing flag and the flush timer.

    Not thread-safe by itself: :class:`core.messaging.chat_turn_service.ChatTurnService`
    uses it under its lock. Every cancelled or replaced timer moves :attr:`revision`
    on, so a timer that fires late sees it is stale and does nothing.
    """

    def __init__(self) -> None:
        self.items: list[BatchItem] = []
        self.typing = False
        self.revision = 0
        self._deadline: float | None = None
        self._timer: threading.Timer | None = None

    def __bool__(self) -> bool:
        return bool(self.items)

    def schedule_flush(self, delay_seconds: float, flush: Callable[..., Any]) -> None:
        """(Re)start the timer: ``flush(expected_revision=...)`` runs after ``delay_seconds``."""
        self.cancel_timer()
        delay = max(0.01, float(delay_seconds))
        self._deadline = time.monotonic() + delay
        timer = threading.Timer(delay, flush, kwargs={"expected_revision": self.revision})
        timer.daemon = True
        self._timer = timer
        timer.start()

    def cancel_timer(self) -> None:
        self.revision += 1
        timer = self._timer
        self._timer = None
        self._deadline = None
        if timer is not None:
            timer.cancel()

    def take(self, separator: str) -> tuple[str, list[dict[str, Any]]]:
        """Combine and forget the buffered fragments; ``("", [])`` when there are none."""
        if not self.items:
            return "", []
        combined = combine_batch(self.items, separator)
        self.items.clear()
        return combined

    def state(self, *, enabled: bool) -> BatchState:
        deadline = self._deadline
        remaining = None if deadline is None else max(0, math.ceil(deadline - time.monotonic()))
        return BatchState(
            enabled=enabled,
            pending_count=len(self.items),
            pending_messages=describe_batch(self.items),
            remaining_seconds=remaining,
            scheduled=deadline is not None,
            typing=self.typing,
        )


__all__ = ["UserBatch"]
