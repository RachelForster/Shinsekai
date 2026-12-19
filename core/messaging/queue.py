"""Queue primitives used by the chat message pipeline."""

from __future__ import annotations

from collections.abc import Callable
from queue import Queue
from typing import List, Optional


class ClearableQueue(Queue):
    """A queue that can atomically discard pending, not in-flight, items."""

    def clear(self, keep: Callable[[object], bool] | None = None) -> None:
        """Discard pending items; those ``keep`` accepts stay, in their order."""
        with self.mutex:
            kept = [item for item in self.queue if keep(item)] if keep is not None else []
            count = len(self.queue) - len(kept)
            self.queue.clear()
            self.queue.extend(kept)
            self.unfinished_tasks = max(0, self.unfinished_tasks - count)
            if self.unfinished_tasks == 0:
                self.all_tasks_done.notify_all()
            self.not_full.notify_all()

    def drain(self, max_items: Optional[int] = None) -> List[object]:
        """Return and account for up to ``max_items`` pending FIFO items."""
        result: List[object] = []
        with self.mutex:
            while self.queue and (max_items is None or len(result) < max_items):
                result.append(self.queue.popleft())
            if result:
                self.unfinished_tasks = max(0, self.unfinished_tasks - len(result))
                if self.unfinished_tasks == 0:
                    self.all_tasks_done.notify_all()
                self.not_full.notify_all()
        return result
