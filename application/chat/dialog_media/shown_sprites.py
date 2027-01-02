"""Which sprite each character shows: what a line keeps when it names none (or the director fails).

A line's sprite is noted when the line is prepared, so the next line of the same turn (prepared
while this one is still voiced) keeps it: the line before always comes on screen first. Across
turns a sprite counts only once its line came on screen. A turn that was interrupted keeps the
sprites of the lines that came on, the one cut off included (its sprite was showing), and forgets
the lines that never did. While such a turn is still settling, the playback ledger says which of its
lines came on; once it settles, its settlement does (``TurnSettlement.segments``).

Without a playback to ask (``bind`` never called), a noted sprite counts at once. Keys are the
characters' configured names; nothing is saved.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable, Collection
from dataclasses import dataclass
import threading
from typing import Any

from application.runtime.extensions import RuntimeSlot

KEPT_TURNS = 8

PresentedNow = Callable[[int], Collection[str]]
"""``presented_now(turn_id)``: the dialog ids of a turn that came on screen so far."""


@dataclass(frozen=True, slots=True)
class _Noted:
    character: str
    dialog_id: str
    sprite: str


def presented_segments_of(playback: Any) -> PresentedNow:
    """``presented_now`` read from a ``PlaybackSettlement``'s ledger (nothing without one)."""
    segments = getattr(getattr(playback, "ledger", None), "turn_segments", None)
    if not callable(segments):
        return lambda _turn_id: ()

    def presented_now(turn_id: int) -> set[str]:
        return {record.key.dialog_id for record in segments(turn_id)}

    return presented_now


class ShownSprites:
    """Thread-safe record of the sprites noted per turn and shown per character."""

    def __init__(self) -> None:
        self._presented_now: PresentedNow | None = None
        self._lock = threading.Lock()
        self._pending: OrderedDict[int, list[_Noted]] = OrderedDict()
        self._shown: dict[str, str] = {}

    def bind(self, presented_now: PresentedNow) -> None:
        """Ask ``presented_now`` which lines of a turn came on; from now on turns settle (``settle``)."""
        self._presented_now = presented_now

    def note(self, character: str, sprite: str, *, turn_id: Any = None, dialog_id: str = "") -> None:
        """A prepared line will show ``sprite``; it counts once the line comes on screen."""
        dialog_id = str(dialog_id or "")
        with self._lock:
            if self._presented_now is None or not isinstance(turn_id, int) or not dialog_id:
                self._shown[character] = sprite  # nothing to wait for
                return
            pending = self._pending.setdefault(turn_id, [])
            pending[:] = [noted for noted in pending if noted.dialog_id != dialog_id]
            pending.append(_Noted(character, dialog_id, sprite))
            while len(self._pending) > KEPT_TURNS:
                self._pending.popitem(last=False)

    def shown(self, character: str, sprite: str) -> None:
        """``sprite`` is on screen now (a replayed line)."""
        with self._lock:
            self._shown[character] = sprite

    def previous(self, character: str, *, turn_id: Any = None) -> str:
        """The sprite ``character`` shows when a line of ``turn_id`` comes on; ``""`` when unknown."""
        with self._lock:
            pending = [(tid, [n for n in items if n.character == character]) for tid, items in self._pending.items()]
            shown = self._shown.get(character, "")
        presented_now = self._presented_now
        for tid, mine in reversed(pending):
            if not mine:
                continue
            if tid == turn_id:
                return mine[-1].sprite
            presented = set(presented_now(tid)) if presented_now is not None else set()
            for noted in reversed(mine):
                if noted.dialog_id in presented:
                    return noted.sprite
        return shown

    def settle(self, settlement: Any) -> None:
        """A turn settled: the sprites of its lines that came on screen count, the others are forgotten."""
        if getattr(settlement, "provisional", False):
            return
        presented = {
            str(getattr(getattr(record, "key", None), "dialog_id", "") or "")
            for record in getattr(settlement, "segments", ()) or ()
        }
        with self._lock:
            for noted in self._pending.pop(getattr(settlement, "turn_id", None), []):
                if noted.dialog_id in presented:
                    self._shown[noted.character] = noted.sprite

    def forget(self, character: str) -> None:
        """``character``'s sprites changed: nothing noted for it means anything any more."""
        with self._lock:
            self._shown.pop(character, None)
            for items in self._pending.values():
                items[:] = [noted for noted in items if noted.character != character]


SHOWN_SPRITES_SLOT: RuntimeSlot[ShownSprites] = RuntimeSlot(
    "shown_sprites",
    legacy_attr="shown_sprites",
)


__all__ = [
    "KEPT_TURNS",
    "PresentedNow",
    "SHOWN_SPRITES_SLOT",
    "ShownSprites",
    "presented_segments_of",
]
