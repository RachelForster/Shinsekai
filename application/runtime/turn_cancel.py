"""The cancellation of the work that prepares one turn's output (director, speech synthesis).

The media worker opens a :func:`cancel_scope` around each dialog item it prepares: the token is
set when the worker stops or the item's turn is cancelled. The director and speech synthesis read
it with :func:`current_cancel_token`, check it before and after every call, send nothing new once it
is set, and discard what comes back late. In-flight network calls are not aborted beyond what the
adapter's own ``cancel`` does.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
import threading
import time


class CancelToken:
    """Set once any of its events is set or its ``check`` says so; never unset."""

    def __init__(self, *events: threading.Event | None, check: Callable[[], bool] | None = None) -> None:
        self._events = tuple(event for event in events if event is not None)
        self._check = check

    def is_set(self) -> bool:
        if any(event.is_set() for event in self._events):
            return True
        return bool(self._check is not None and self._check())

    def wait(self, event: threading.Event, timeout: float, *, step: float = 0.05) -> bool | None:
        """Wait up to ``timeout`` seconds for ``event``: True when set, None when cancelled first."""
        if not self._events and self._check is None:  # never cancelled: a plain wait
            return event.wait(timeout)
        deadline = time.monotonic() + max(0.0, float(timeout))
        while True:
            if self.is_set():
                return None
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return event.is_set()
            if event.wait(min(step, remaining)):
                return True


NEVER_CANCELLED = CancelToken()

_current: ContextVar[CancelToken | None] = ContextVar("shinsekai_turn_cancel", default=None)


@contextmanager
def cancel_scope(token: CancelToken) -> Iterator[None]:
    """Make ``token`` the cancellation of the work run in this context."""
    reset = _current.set(token)
    try:
        yield
    finally:
        _current.reset(reset)


def current_cancel_token() -> CancelToken:
    """The cancellation of the work run in this context; never set outside a scope."""
    return _current.get() or NEVER_CANCELLED


__all__ = ["CancelToken", "NEVER_CANCELLED", "cancel_scope", "current_cancel_token"]
