"""Dialog items reach the presentation queue in the order they reached the media stage.

The media stage prepares the next item while the one before it is still being voiced (see
``workers.dialog_media_pipeline``). Line 2 must still never show before line 1, whichever is ready
first. :class:`LineOrder` numbers the items as the stage takes them (:meth:`LineOrder.open`) and
gives each its own writer. The oldest open item writes straight through; a later item's output is
held until every item before it is closed, then released in order. Output that outlives its turn
(a CG made in the background) is never held. The held output of a dropped item, or of an item
whose turn was cancelled meanwhile, is discarded.

Two records count how this goes (identifiers and durations only, never text):

* ``chat.order.held``: an item's output had to wait for an earlier item; once per such item, with
  how many outputs and how long the first one waited.
* ``chat.order.misordered``: :class:`PresentedOrder` checks the order once more where the output
  is presented. An item presented after a later item of the same turn, or a segment after a later
  segment of its own item, is logged. It should never happen; holding is the normal case and is
  counted apart.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
import itertools
import threading
import time
from typing import Any

from sdk.logging import get_logger

from .latency.probe import counted, milliseconds
from .latency.scope import TimingIdentity
from .turn_output import OutputLayer, outlives_turn

logger = get_logger(__name__)

ORDER_HELD_EVENT = "chat.order.held"
ORDER_MISORDERED_EVENT = "chat.order.misordered"
KEPT_TURNS = 16

_OPEN, _CLOSED, _DROPPED = "open", "closed", "dropped"
_SEQS = itertools.count(1)
"""Item numbers, process-wide: a new session's worker (whose turn ids start over) numbers on."""


class PresentedOrder:
    """Which item each output belongs to, and whether outputs are presented in item order."""

    def __init__(self, kept_turns: int = KEPT_TURNS) -> None:
        self._lock = threading.Lock()
        self._kept_turns = kept_turns
        self._seqs: OrderedDict[int, dict[str, int]] = OrderedDict()
        self._shown: dict[int, tuple[int, dict[str, int]]] = {}

    def note(self, turn_id: Any, dialog_id: str, seq: int) -> None:
        """Item number ``seq`` of the media stage is ``dialog_id`` of turn ``turn_id``."""
        if not isinstance(turn_id, int) or not dialog_id:
            return
        with self._lock:
            self._seqs.setdefault(turn_id, {})[dialog_id] = seq
            self._seqs.move_to_end(turn_id)
            while len(self._seqs) > self._kept_turns:
                dropped, _ = self._seqs.popitem(last=False)
                self._shown.pop(dropped, None)

    def presented(self, out: Any) -> bool:
        """Check ``out``, which is being presented; True (and logged) when it is out of order."""
        turn_id = getattr(out, "turn_id", None)
        dialog_id = str(getattr(out, "dialog_id", "") or "")
        if not isinstance(turn_id, int) or not dialog_id or outlives_turn(out):
            return False
        segment = getattr(out, "segment_index", None)
        with self._lock:
            seq = self._seqs.get(turn_id, {}).get(dialog_id)
            if seq is None:
                return False
            highest, segments = self._shown.get(turn_id, (0, {}))
            last_segment = segments.get(dialog_id)
            misordered = seq < highest or (
                isinstance(segment, int) and last_segment is not None and segment < last_segment
            )
            if isinstance(segment, int):
                segments[dialog_id] = max(segment, last_segment if last_segment is not None else segment)
            self._shown[turn_id] = (max(highest, seq), segments)
        if misordered:
            identity = TimingIdentity(turn_id, dialog_id)
            logger.warning(
                "A dialog item was presented out of order",
                extra=counted(
                    ORDER_MISORDERED_EVENT, identity=identity, segment_index=segment, seq=seq, presented_after=highest
                ),
            )
        return misordered


presented_order = PresentedOrder()
"""The check of this process; the presentation worker reports to it."""


class _Slot:
    __slots__ = ("seq", "turn_id", "dialog_id", "queue", "cancelled", "state", "held", "held_since")

    def __init__(self, seq: int, turn_id: Any, dialog_id: str, queue: Any, cancelled: Callable[[], bool]) -> None:
        self.seq = seq
        self.turn_id = turn_id if isinstance(turn_id, int) else None
        self.dialog_id = dialog_id
        self.queue = queue
        self.cancelled = cancelled
        self.state = _OPEN
        self.held: list[tuple[Any, tuple[Any, ...], dict[str, Any]]] = []
        self.held_since: float | None = None


class LineWriter(OutputLayer):
    """The presentation queue as one item writes to it: held while an earlier item is open."""

    def __init__(self, order: LineOrder, slot: _Slot) -> None:
        super().__init__(slot.queue)
        self._order = order
        self._slot = slot

    @property
    def seq(self) -> int:
        return self._slot.seq

    def put(self, item: Any, *args: Any, **kwargs: Any) -> Any:
        return self._order._put(self._slot, item, args, kwargs)


class LineOrder:
    """Numbers the items of the media stage and releases their output in that order."""

    def __init__(self, *, clock: Callable[[], float] = time.monotonic, watch: PresentedOrder | None = None) -> None:
        self._lock = threading.Lock()
        self._slots: OrderedDict[int, _Slot] = OrderedDict()
        self._clock = clock
        self._watch = watch if watch is not None else presented_order

    def open(self, item: Any, queue: Any, *, cancelled: Callable[[], bool] = lambda: False) -> LineWriter:
        """Number ``item``; its output goes to ``queue`` through the returned writer.

        ``cancelled`` says when the item's held output must be discarded instead of released.
        """
        dialog_id = str(getattr(item, "dialog_id", "") or "")
        with self._lock:
            slot = _Slot(next(_SEQS), getattr(item, "turn_id", None), dialog_id, queue, cancelled)
            self._slots[slot.seq] = slot
        self._watch.note(slot.turn_id, dialog_id, slot.seq)
        return LineWriter(self, slot)

    def close(self, writer: LineWriter, *, dropped: bool = False) -> None:
        """The item is done (or ``dropped``): release what waited for it."""
        slot = writer._slot
        with self._lock:
            if slot.state != _OPEN:
                return
            slot.state = _DROPPED if dropped else _CLOSED
            records = self._advance_locked()
        self._log_held(records)

    def held_count(self) -> int:
        """Outputs waiting for an earlier item (tests and diagnostics)."""
        with self._lock:
            return sum(len(slot.held) for slot in self._slots.values())

    def _put(self, slot: _Slot, item: Any, args: tuple[Any, ...], kwargs: dict[str, Any]) -> Any:
        if outlives_turn(item):
            return slot.queue.put(item, *args, **kwargs)
        with self._lock:
            if slot.state == _DROPPED:
                return None
            if slot.seq not in self._slots or next(iter(self._slots)) == slot.seq:  # every earlier item is closed
                return slot.queue.put(item, *args, **kwargs)
            if slot.held_since is None:
                slot.held_since = self._clock()
            slot.held.append((item, args, kwargs))
            return None

    def _advance_locked(self) -> list[tuple[_Slot, int, float, bool]]:
        """Release the oldest open item's held output; forget the closed items before it."""
        records: list[tuple[_Slot, int, float, bool]] = []
        while self._slots:
            head = next(iter(self._slots.values()))
            if head.held:
                held, head.held = head.held, []
                waited = self._clock() - (head.held_since if head.held_since is not None else self._clock())
                released = head.state != _DROPPED and not head.cancelled()
                if released:
                    for item, args, kwargs in held:
                        head.queue.put(item, *args, **kwargs)
                records.append((head, len(held), waited, released))
            if head.state == _OPEN:
                break
            self._slots.popitem(last=False)
        return records

    @staticmethod
    def _log_held(records: list[tuple[_Slot, int, float, bool]]) -> None:
        for slot, outputs, waited, released in records:
            logger.info(
                "Dialog item output waited for an earlier item",
                extra=counted(
                    ORDER_HELD_EVENT,
                    identity=TimingIdentity(slot.turn_id, slot.dialog_id),
                    seq=slot.seq,
                    outputs=outputs,
                    held_ms=milliseconds(waited),
                    released=released,
                ),
            )


__all__ = [
    "LineOrder",
    "LineWriter",
    "ORDER_HELD_EVENT",
    "ORDER_MISORDERED_EVENT",
    "PresentedOrder",
    "presented_order",
]
