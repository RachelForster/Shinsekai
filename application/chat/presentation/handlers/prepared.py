"""A dialog item split in two steps: what is prepared ahead, and the rest that shows it.

The media stage can prepare the next item (look up its sprite, ask the stage director) while the
item before it is still being voiced. A handler that can do so offers ``prepare(msg)``: it does the
first step and returns a :class:`PreparedItem` holding the second, or ``None`` when the item is
already done. Every other handler runs whole as the second step.

The second step runs exactly once (:meth:`PreparedItem.run`), or the item is dropped unrun
(:meth:`PreparedItem.discard`, e.g. its turn was interrupted meanwhile); either way ``release``
undoes what the first step left showing (the busy indicator) once.
"""

from __future__ import annotations

from collections.abc import Callable
import threading


def _nothing() -> None:
    return None


class PreparedItem:
    """The second step of one dialog item; ``release`` runs once after it, or when it is dropped."""

    def __init__(self, step: Callable[[], None], *, release: Callable[[], None] = _nothing) -> None:
        self._step = step
        self._release = release
        self._lock = threading.Lock()
        self._released = False

    def run(self) -> None:
        try:
            self._step()
        finally:
            self.discard()

    def discard(self) -> None:
        with self._lock:
            if self._released:
                return
            self._released = True
        self._release()


def whole(step: Callable[[], None]) -> PreparedItem:
    """An item with nothing to prepare: all of it is the second step."""
    return PreparedItem(step)


__all__ = ["PreparedItem", "whole"]
