"""Which turn, dialog item and segment a timing belongs to, bound where the work for it runs.

A timing is attributed when it is taken, never afterwards from "the turn in progress": by the time
a director answer, a synthesized clip or a voice receipt comes back, a newer turn may have begun.
The workers open a :func:`timing_scope` around the work of one item (the media worker around the
dialog item it prepares, the presentation worker around the segment it presents); everything
timed inside, on that thread, carries the item's identifiers.

The identifiers are those of :mod:`core.messaging.turn_identity`, reused as they are: the turn
(``TurnHandle.id``), the dialog item (``dialog_id``) and the segment (``segment_index``) stamped on
``LLMDialogMessage`` / ``PresentationMessage``; a playback attempt adds its ``playbackId``. They are
hashes and counters, never text.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class TimingIdentity:
    """The turn, dialog item and segment a timing belongs to; ``turn_id`` None when unbound."""

    turn_id: int | None = None
    dialog_id: str = ""
    segment_index: int | None = None

    def fields(self) -> dict[str, Any]:
        """The identifiers as log fields (``segment_index`` only when known)."""
        fields: dict[str, Any] = {"turn_id": self.turn_id, "dialog_id": self.dialog_id}
        if self.segment_index is not None:
            fields["segment_index"] = self.segment_index
        return fields


UNBOUND = TimingIdentity()

_current: ContextVar[TimingIdentity] = ContextVar("shinsekai_timing_identity", default=UNBOUND)


def identity_of(message: Any) -> TimingIdentity:
    """The identifiers stamped on a dialog or presentation message (unbound when it has none)."""
    turn_id = getattr(message, "turn_id", None)
    segment_index = getattr(message, "segment_index", None)
    return TimingIdentity(
        turn_id=int(turn_id) if isinstance(turn_id, int) and not isinstance(turn_id, bool) else None,
        dialog_id=str(getattr(message, "dialog_id", "") or ""),
        segment_index=segment_index if isinstance(segment_index, int) and not isinstance(segment_index, bool) else None,
    )


@contextmanager
def timing_scope(identity: TimingIdentity) -> Iterator[TimingIdentity]:
    """Attribute what is timed in this context (on this thread) to ``identity``."""
    reset = _current.set(identity)
    try:
        yield identity
    finally:
        _current.reset(reset)


def timing_scope_of(message: Any):
    """:func:`timing_scope` for the identifiers stamped on ``message``."""
    return timing_scope(identity_of(message))


def current_timing_identity() -> TimingIdentity:
    """The identity timings taken here belong to; :data:`UNBOUND` outside any scope."""
    return _current.get()


__all__ = [
    "TimingIdentity",
    "UNBOUND",
    "current_timing_identity",
    "identity_of",
    "timing_scope",
    "timing_scope_of",
]
