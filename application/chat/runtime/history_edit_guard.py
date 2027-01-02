"""Let session parts hold still while the chat history is reverted or cleared.

A guard is ``guard(reason) -> context manager``. The command dispatcher enters every guard
before it reverts or clears the history and leaves them once the edit and its listeners ran.
Clearing closes and deletes the session database; a part that works on it from its own
thread (the task-report poller) uses the hold so it cannot reopen the file in between.

A guard that fails to enter is logged and skipped: it must never keep the user from
editing the history.
"""

from __future__ import annotations

import functools
import threading
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from typing import Any, TypeVar

from sdk.logging import get_logger

logger = get_logger(__name__)

HistoryEditGuard = Callable[[str], AbstractContextManager[Any]]
_Method = TypeVar("_Method", bound=Callable[..., Any])


class HistoryEditGuards:
    """The guards entered around one history edit, in the order they were added."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._guards: list[HistoryEditGuard] = []

    def add(self, guard: HistoryEditGuard) -> None:
        with self._lock:
            if callable(guard) and guard not in self._guards:
                self._guards.append(guard)

    @contextmanager
    def hold(self, reason: str) -> Iterator[None]:
        with self._lock:
            guards = tuple(self._guards)
        with ExitStack() as stack:
            for guard in guards:
                try:
                    stack.enter_context(guard(reason))
                except Exception:
                    logger.exception("History edit guard failed to enter", extra={
                        "event": "chat.history_edit.guard_failed", "reason": reason})
            yield


def guarded_history_edit(reason: str) -> Callable[[_Method], _Method]:
    """Run a dispatcher method inside ``self.history_edit_guards.hold(reason)``."""

    def decorate(method: _Method) -> _Method:
        @functools.wraps(method)
        def run(self: Any, *args: Any, **kwargs: Any) -> Any:
            guards = getattr(self, "history_edit_guards", None)
            if guards is None:
                return method(self, *args, **kwargs)
            with guards.hold(reason):
                return method(self, *args, **kwargs)

        return run  # type: ignore[return-value]

    return decorate


__all__ = ["HistoryEditGuard", "HistoryEditGuards", "guarded_history_edit"]
