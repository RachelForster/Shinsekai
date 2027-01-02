"""The presentation queue as seen by the media stage while it prepares one dialog item.

:class:`TurnOutputQueue` binds every presentation message put while one dialog item is prepared to
the turn that produced it (``PresentationMessage.turn_id``) and numbers the item's own messages
(``segment_index``, from 0; see :mod:`core.messaging.turn_identity`). It drops new output once the
media worker stops or the turn is cancelled. Work that must outlive the turn on purpose (a CG
picture) puts through :func:`detached_queue` and checks its own validity instead.
"""

from __future__ import annotations

import threading
from typing import Any

from sdk.messages import PresentationMessage


class OutputLayer:
    """A view of the presentation queue that decides what ``put`` does; the rest passes through."""

    def __init__(self, queue: Any) -> None:
        self._queue = queue

    @property
    def detached(self) -> Any:
        """The queue underneath, without this layer's rule."""
        return self._queue

    def put(self, item: Any, *args: Any, **kwargs: Any) -> Any:
        return self._queue.put(item, *args, **kwargs)

    def put_nowait(self, item: Any) -> Any:
        return self.put(item, block=False)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._queue, name)


class TurnOutputQueue(OutputLayer):
    """Delegate queue operations; stamp turn and segment on new output, drop it after cancellation."""

    def __init__(
        self,
        queue: Any,
        *cancel_events: threading.Event | None,
        turn_id: int | None = None,
        dialog_id: str = "",
    ) -> None:
        super().__init__(queue)
        self._cancel_events = tuple(event for event in cancel_events if event is not None)
        self._turn_id = turn_id
        self._dialog_id = str(dialog_id or "")
        self._segments = 0
        self._lock = threading.Lock()

    def _cancelled(self) -> bool:
        return any(event.is_set() for event in self._cancel_events)

    def put(self, item: Any, *args: Any, **kwargs: Any) -> Any:
        if self._cancelled():
            return None
        return self._queue.put(self._stamped(item), *args, **kwargs)

    def _stamped(self, item: Any) -> Any:
        if not isinstance(item, PresentationMessage):
            return item
        update: dict[str, Any] = {}
        if item.turn_id is None and self._turn_id is not None:
            update["turn_id"] = self._turn_id
        if item.segment_index is None and self._dialog_id and item.dialog_id == self._dialog_id:
            with self._lock:
                update["segment_index"] = self._segments
                self._segments += 1
        return item.model_copy(update=update) if update else item


def detached_queue(queue: Any) -> Any:
    """``queue`` without any turn-bound or ordering layer: output that is valid after its turn ended."""
    while isinstance(queue, OutputLayer):
        queue = queue.detached
    return queue


def outlives_turn(item: Any) -> bool:
    """Output that stays when its turn is cancelled (``PresentationMessage.session_epoch``)."""
    return getattr(item, "session_epoch", None) is not None


def clear_turn_output(queue: Any) -> None:
    """Drop the pending output of a cancelled turn; output that outlives its turn stays."""
    clear = getattr(queue, "clear", None)
    if not callable(clear):
        return
    try:
        clear(keep=outlives_turn)
    except TypeError:  # a queue without selective clearing
        clear()


__all__ = ["OutputLayer", "TurnOutputQueue", "clear_turn_output", "detached_queue", "outlives_turn"]
