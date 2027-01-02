"""Which segment of a reply really reached the user: settled once per segment, never inferred.

The generation side only stages content: a line that was written, directed, voiced or queued
has not been heard. A segment enters this ledger when the presentation worker starts showing it
and settles exactly once:

* a segment with no voice to play (text only, or a player line read silently) is said as soon as
  its text is on screen;
* a voiced segment settles on its playback's terminal state: ``finished`` (and a user skip, which
  means the user read it and moved on) is said; ``interrupted``, ``failed`` and ``timed_out`` are
  not;
* a voiced segment whose synthesis failed (no clip) is ``failed`` from the start;
* a voiced segment that never got a playback attempt but whose presentation returned on its own
  (the clip went missing, the line fell back to its text pause) is said as text; one cut off by a
  stop before its voice started is ``unplayed``.

Receipts are accepted per playback attempt (``playbackId``): a late or repeated receipt only
updates its own attempt and never re-settles a segment. Nothing is trimmed to a "longest
successful prefix": a failed middle segment leaves the later finished ones said. No word-level
alignment exists, so a segment is never split.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from enum import Enum
import threading

from core.messaging.turn_identity import PlaybackAttemptRef, SegmentKey, SessionScope


class SegmentState(str, Enum):
    PRESENTING = "presenting"
    SHOWN = "shown"
    FINISHED = "finished"
    SKIPPED = "skipped"
    INTERRUPTED = "interrupted"
    FAILED = "failed"
    TIMED_OUT = "timed_out"
    UNPLAYED = "unplayed"


SAID_STATES = frozenset({SegmentState.SHOWN, SegmentState.FINISHED, SegmentState.SKIPPED})
_VOICE_TERMINALS = {
    "finished": SegmentState.FINISHED,
    "interrupted": SegmentState.INTERRUPTED,
    "failed": SegmentState.FAILED,
    "timed_out": SegmentState.TIMED_OUT,
}


@dataclass(frozen=True, slots=True)
class SegmentRecord:
    """One presented segment and how it ended (a snapshot; the ledger keeps its own copy)."""

    key: SegmentKey
    voice_expected: bool
    final: bool = True
    """True on the last segment of its dialog item (``PresentationMessage.is_final_segment``)."""
    spoken_text: str = ""
    """The text this segment's clip was synthesized from, when the voice stage reported it."""
    state: SegmentState = SegmentState.PRESENTING
    attempts: tuple[tuple[str, str], ...] = ()
    """``(playbackId, terminal state or "")`` per playback attempt, oldest first."""
    skip_requested: bool = False

    @property
    def said(self) -> bool:
        return self.state in SAID_STATES

    @property
    def settled(self) -> bool:
        return self.state is not SegmentState.PRESENTING


@dataclass(frozen=True, slots=True)
class ReplyLine:
    """One spoken line of a reply, quoted as written (model output: untrusted text)."""

    speaker: str
    text: str


@dataclass(frozen=True, slots=True)
class TurnSettlement:
    """What one turn really said, published once per turn (``provisional`` snapshots may precede it).

    ``spoken_dialog_ids`` are the dialog items with at least one said segment, in presentation
    order; ``complete_dialog_ids`` those said in full. ``said_content`` is the reply as the model
    will read it from now on (``None`` when no stored reply was found, ``""`` when nothing of it was
    said). ``origin`` is ``"chat"`` for turns the LLM worker opened and ``"external"`` for turns
    that only presented output (novel theater and other hosts); external turns have no reply.

    A settlement of a reply that was not said in full also names ``unsaid_lines`` (each line written
    but not heard in full, as written, in order) and ``said_tail`` (the last line the user heard, or
    the heard fragments of it; ``None`` when nothing was heard). Both are empty otherwise. They are
    taken from the same view as ``said_content``: a provisional snapshot names what is unheard so far
    (a line still playing counts as unheard), its final settlement what was unheard in the end.

    ``reply_folded``: automatic compaction folded the reply away while it was still pending and read
    less of it than was heard in the end. ``said_content`` is then what was heard, but the model's
    history no longer holds the reply and long-term memory has not learned that part yet.
    """

    session: SessionScope
    turn_id: int
    history_turn_id: str
    outcome: str
    segments: tuple[SegmentRecord, ...] = ()
    spoken_dialog_ids: tuple[str, ...] = ()
    complete_dialog_ids: tuple[str, ...] = ()
    said_content: str | None = None
    reply_turn_seq: int | None = None
    origin: str = "chat"
    provisional: bool = False
    said_tail: ReplyLine | None = None
    unsaid_lines: tuple[ReplyLine, ...] = ()
    reply_folded: bool = False


@dataclass(slots=True)
class _Segment:
    record: SegmentRecord
    attempts: dict[str, str] = field(default_factory=dict)


class PlaybackLedger:
    """Thread-safe record of presented segments, keyed by :class:`SegmentKey`."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._segments: dict[SegmentKey, _Segment] = {}
        self._attempt_owner: dict[str, SegmentKey] = {}

    def begin_segment(
        self,
        key: SegmentKey,
        *,
        voice_expected: bool,
        final: bool = True,
        voice_failed: bool = False,
        spoken_text: str = "",
    ) -> SegmentRecord:
        """Record that ``key`` is being presented now; a repeated call keeps the first record."""
        with self._lock:
            existing = self._segments.get(key)
            if existing is not None:
                return self._snapshot(existing)
            if voice_failed:
                state = SegmentState.FAILED
            elif voice_expected:
                state = SegmentState.PRESENTING
            else:
                state = SegmentState.SHOWN
            segment = _Segment(
                SegmentRecord(
                    key=key,
                    voice_expected=bool(voice_expected or voice_failed),
                    final=bool(final),
                    spoken_text=str(spoken_text or ""),
                    state=state,
                )
            )
            self._segments[key] = segment
            return self._snapshot(segment)

    def attempt_started(self, ref: PlaybackAttemptRef) -> bool:
        """Bind playback attempt ``ref.playback_id`` to its segment; False when it cannot count."""
        playback_id = str(ref.playback_id or "")
        with self._lock:
            segment = self._segments.get(ref.segment)
            if not playback_id or segment is None or segment.record.settled:
                return False
            if playback_id in self._attempt_owner:
                return self._attempt_owner[playback_id] == ref.segment
            segment.attempts[playback_id] = ""
            self._attempt_owner[playback_id] = ref.segment
            return True

    def attempt_ended(self, playback_id: str, state: str) -> bool:
        """Accept a terminal receipt for one attempt; True when it settled the segment now.

        A receipt for an attempt that already ended, for an attempt that is not the segment's
        latest, or for a segment that already settled changes nothing beyond its own attempt.
        """
        terminal = _VOICE_TERMINALS.get(str(getattr(state, "value", state) or ""))
        with self._lock:
            key = self._attempt_owner.get(str(playback_id or ""))
            segment = self._segments.get(key) if key is not None else None
            if terminal is None or segment is None or segment.attempts.get(playback_id):
                return False
            segment.attempts[playback_id] = terminal.value
            latest = next(reversed(segment.attempts))
            if segment.record.settled or latest != playback_id:
                return False
            if terminal is SegmentState.INTERRUPTED and segment.record.skip_requested:
                terminal = SegmentState.SKIPPED
            segment.record = replace(segment.record, state=terminal)
            return True

    def request_skip(self, key: SegmentKey | None) -> None:
        """The user advanced past ``key``: its voice cut short by this skip still counts as read."""
        with self._lock:
            segment = self._segments.get(key) if key is not None else None
            if segment is not None and not segment.record.settled:
                segment.record = replace(segment.record, skip_requested=True)

    def end_segment(self, key: SegmentKey, *, interrupted: bool) -> SegmentRecord | None:
        """Presentation of ``key`` returned; settle a segment no playback receipt settled."""
        with self._lock:
            segment = self._segments.get(key)
            if segment is None:
                return None
            if not segment.record.settled:
                segment.record = replace(
                    segment.record, state=self._unreceipted_state(segment, interrupted=interrupted)
                )
            return self._snapshot(segment)

    def turn_segments(self, turn_id: int) -> tuple[SegmentRecord, ...]:
        """Snapshot the turn's segments without settling them (for a provisional view)."""
        with self._lock:
            return tuple(self._snapshot(s) for k, s in self._segments.items() if k.turn_id == turn_id)

    def close_turn(self, turn_id: int) -> tuple[SegmentRecord, ...]:
        """Settle what is still open for ``turn_id`` as not heard, forget the turn, return it all."""
        with self._lock:
            keys = [key for key in self._segments if key.turn_id == turn_id]
            records: list[SegmentRecord] = []
            for key in keys:
                segment = self._segments.pop(key)
                if not segment.record.settled:
                    segment.record = replace(
                        segment.record, state=self._unreceipted_state(segment, interrupted=True)
                    )
                records.append(self._snapshot(segment))
                for playback_id in segment.attempts:
                    self._attempt_owner.pop(playback_id, None)
            return tuple(records)

    @staticmethod
    def _unreceipted_state(segment: _Segment, *, interrupted: bool) -> SegmentState:
        if segment.attempts:
            return SegmentState.SKIPPED if segment.record.skip_requested else SegmentState.INTERRUPTED
        if not interrupted or segment.record.skip_requested:
            return SegmentState.SHOWN
        return SegmentState.UNPLAYED

    @staticmethod
    def _snapshot(segment: _Segment) -> SegmentRecord:
        return replace(segment.record, attempts=tuple(segment.attempts.items()))


__all__ = [
    "PlaybackLedger",
    "ReplyLine",
    "SAID_STATES",
    "SegmentRecord",
    "SegmentState",
    "TurnSettlement",
]
