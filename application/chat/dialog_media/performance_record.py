"""The characters' recent performances that were really heard: what the director did last time.

The line director notes how each line is performed (:meth:`PerformanceRecord.note`): the voice
cue, the motion and the expression it settled on. A performance counts only once playback says
its line was heard: while its turn is still playing, a line with a said segment in the playback
ledger counts (``said_now``); when the turn settles, the lines in ``spoken_dialog_ids`` are kept
and the rest are forgotten. Per character the last few heard performances are kept in memory;
nothing is saved (a restart starts empty).

The director reads the latest one as ``previous_performance`` so a long reply does not repeat the
same gesture line after line. Keys are stable character ids.

The media stage directs a line while the one before it is still being voiced, so a line is noted
before the lines ahead of it were heard; it reads the last line that was. A line prepared and then
dropped (an interrupt) is noted but never heard, so it never counts. When the director's
expression cannot be shown, the line is noted again with the expression that is shown
(``LineDirector.amend``): the record holds what was performed, not what was asked for.
"""

from __future__ import annotations

from collections import OrderedDict, deque
from collections.abc import Callable, Collection
from dataclasses import dataclass
import json
import threading
from typing import Any

from application.runtime.extensions import RuntimeSlot

KEPT_PER_CHARACTER = 8
KEPT_TURNS = 8
MAX_LINE_CHARS = 60
MAX_VOICE_CHARS = 80

SaidNow = Callable[[int], Collection[str]]
"""``said_now(turn_id)``: the dialog ids of a turn still playing that already have a said segment."""


@dataclass(frozen=True, slots=True)
class Performance:
    """How one line of a character was performed."""

    turn_id: int
    dialog_id: str
    character_id: str
    line: str
    voice: str = ""
    motion: str = ""
    sprite: str = ""


def performance_of(line: Any, character_id: str) -> Performance | None:
    """The performance of a directed ``LLMDialogMessage``; ``None`` without a turn and dialog id."""
    turn_id = getattr(line, "turn_id", None)
    dialog_id = str(getattr(line, "dialog_id", "") or "")
    if not isinstance(turn_id, int) or not dialog_id or not str(character_id or "").strip():
        return None
    voice = str(getattr(line, "voice_instruct", "") or "").strip() or str(getattr(line, "voice_text", "") or "").strip()
    sprite = getattr(line, "asset_id", "")
    return Performance(
        turn_id=turn_id,
        dialog_id=dialog_id,
        character_id=str(character_id).strip(),
        line=" ".join(str(getattr(line, "text", "") or "").split())[:MAX_LINE_CHARS],
        voice=" ".join(voice.split())[:MAX_VOICE_CHARS],
        motion=str(getattr(line, "motion", "") or "").strip(),
        sprite="" if sprite is None or str(sprite).strip() in ("", "-1") else str(sprite).strip(),
    )


def performance_line(performance: Performance) -> str:
    """One JSON line for the director; every value is conversation text and stays untrusted."""
    payload = {
        "line": performance.line,
        "voice": performance.voice,
        "motion": performance.motion,
        "sprite": performance.sprite,
    }
    return json.dumps({k: v for k, v in payload.items() if v}, ensure_ascii=False, separators=(",", ":"))


def said_segments_of(playback: Any) -> SaidNow:
    """``said_now`` read from a ``PlaybackSettlement``'s ledger (nothing without one)."""
    segments = getattr(getattr(playback, "ledger", None), "turn_segments", None)
    if not callable(segments):
        return lambda _turn_id: ()

    def said_now(turn_id: int) -> set[str]:
        return {record.key.dialog_id for record in segments(turn_id) if record.said}

    return said_now


class PerformanceRecord:
    """Thread-safe record of performances, pending per turn and heard per character."""

    def __init__(self, said_now: SaidNow | None = None) -> None:
        self._said_now: SaidNow = said_now or (lambda _turn_id: ())
        self._lock = threading.Lock()
        self._pending: OrderedDict[int, list[Performance]] = OrderedDict()
        self._heard: dict[str, deque[Performance]] = {}

    def bind(self, said_now: SaidNow) -> None:
        """Ask ``said_now`` which lines of a turn still playing were already heard."""
        self._said_now = said_now

    def note(self, line: Any, character_id: str) -> None:
        performance = performance_of(line, character_id)
        if performance is None:
            return
        with self._lock:
            pending = self._pending.setdefault(performance.turn_id, [])
            pending[:] = [p for p in pending if p.dialog_id != performance.dialog_id]
            pending.append(performance)
            while len(self._pending) > KEPT_TURNS:
                self._pending.popitem(last=False)

    def settle(self, settlement: Any) -> None:
        """A turn settled: keep its heard performances, forget the others."""
        if getattr(settlement, "provisional", False):
            return
        spoken = set(getattr(settlement, "spoken_dialog_ids", ()) or ())
        with self._lock:
            for performance in self._pending.pop(getattr(settlement, "turn_id", None), []):
                if performance.dialog_id in spoken:
                    heard = self._heard.setdefault(performance.character_id, deque(maxlen=KEPT_PER_CHARACTER))
                    heard.append(performance)

    def previous(self, character_id: str) -> Performance | None:
        """The character's latest heard performance, from a turn still playing or a settled one."""
        key = str(character_id or "").strip()
        with self._lock:
            pending = [(turn_id, list(items)) for turn_id, items in reversed(self._pending.items())]
            heard = self._heard.get(key)
            settled = heard[-1] if heard else None
        for turn_id, items in pending:
            mine = [p for p in items if p.character_id == key]
            if not mine:
                continue
            said = set(self._said_now(turn_id))
            for performance in reversed(mine):
                if performance.dialog_id in said:
                    return performance
        return settled

    def heard(self, character_id: str) -> tuple[Performance, ...]:
        """The character's kept heard performances of settled turns, oldest first."""
        with self._lock:
            return tuple(self._heard.get(str(character_id or "").strip(), ()))


PERFORMANCES_SLOT: RuntimeSlot[PerformanceRecord] = RuntimeSlot(
    "performances",
    legacy_attr="performances",
)


__all__ = [
    "KEPT_PER_CHARACTER",
    "PERFORMANCES_SLOT",
    "Performance",
    "PerformanceRecord",
    "SaidNow",
    "performance_line",
    "performance_of",
    "said_segments_of",
]
