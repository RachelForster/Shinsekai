"""Settle each chat turn on what really reached the user, and tell downstream readers once.

Producers (all optional, wired by the workers):

* the LLM worker opens a turn with its durable ``history_turn_id`` and reports when generation
  is done; the dialog reply it stores is marked pending;
* the voice stage reports which text each clip was synthesized from (``note_clip``);
* the presentation worker reports each segment it starts and finishes, user skips and idle;
* the voice playback controller reports each attempt's request and true terminal state.

A turn settles when its outcome is known (``ChatTurnService`` turn listener) and its generation
is done. A superseded turn may still be presenting leftover lines: at supersede time a
provisional snapshot is written (so the next request reads only what was heard so far) and the
final settlement follows when the presentation moves on to a newer turn or goes idle.

Consumers call :meth:`PlaybackSettlement.subscribe` (pushed once per turn, on the thread that
settled it) or :meth:`PlaybackSettlement.settlement` (the last few turns). Novel theater turns are
not opened here and settle as ``origin="external"`` without a reply.

When the session closes, :meth:`PlaybackSettlement.hold` comes before the turns end, so none
settles while its voice may still be playing; once the workers have stopped,
:meth:`PlaybackSettlement.finish` settles every open turn on what was heard, before the history is
saved, and later reports are ignored.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
import logging
import threading
from typing import Any

from ai.tts.voice_tags import INLINE_VOICE_TAG_RE
from core.chat_history.playback_marks import SaidSegment, rebuild_said_content, said_line_text
from core.chat_history.playback_unsaid import unsaid_reply_lines
from core.messaging.playback_ledger import PlaybackLedger, SegmentRecord, TurnSettlement
from core.messaging.turn_identity import PlaybackAttemptRef, SegmentKey, SessionScope
from core.messaging.turn_lifecycle import TurnOutcome
from sdk.host.voice_tags import strip_voice_tone_tags

logger = logging.getLogger(__name__)

RECENT_SETTLEMENTS = 32
RECENT_CLIPS = 256

SettlementListener = Callable[[TurnSettlement], None]


@dataclass(slots=True)
class _Turn:
    scope: SessionScope
    history_turn_id: str = ""
    outcome: TurnOutcome | None = None
    generation_done: bool = False
    settled: bool = False


class PlaybackSettlement:
    """Thread-safe turn settlement over a :class:`PlaybackLedger`."""

    def __init__(self, ledger: PlaybackLedger | None = None) -> None:
        self.ledger = ledger or PlaybackLedger()
        self._lock = threading.RLock()
        self._turns: dict[int, _Turn] = {}
        self._settled: OrderedDict[int, TurnSettlement] = OrderedDict()
        self._subscribers: list[SettlementListener] = []
        self._clip_texts: OrderedDict[str, str] = OrderedDict()
        self._presenting: SegmentKey | None = None
        self._history: Any = None
        self._service: Any = None
        self._remove_listener: Callable[[], None] | None = None
        self._holding = False  # the session is closing: turns settle in ``finish``
        self._finished = False

    # -- wiring ---------------------------------------------------------------------------
    @property
    def bound(self) -> bool:
        return self._service is not None

    def bind(self, turn_service: Any, history: Any) -> None:
        """Hear ``turn_service``'s turns; ``history`` stores replies (``settle_pending_reply``)."""
        with self._lock:
            self._history = history
            if self._service is turn_service:
                return
            remove, self._remove_listener = self._remove_listener, None
            self._service = turn_service
        if remove is not None:
            remove()
        add = getattr(turn_service, "add_turn_listener", None)
        if callable(add):
            self._remove_listener = add(on_begin=self._on_begin, on_end=self._on_end)

    def subscribe(self, callback: SettlementListener) -> Callable[[], None]:
        """Hear every settlement (provisional ones included); returns a remover."""
        with self._lock:
            self._subscribers.append(callback)

        def remove() -> None:
            with self._lock:
                if callback in self._subscribers:
                    self._subscribers.remove(callback)

        return remove

    def settlement(self, turn_id: int) -> TurnSettlement | None:
        with self._lock:
            return self._settled.get(int(turn_id))

    # -- session close --------------------------------------------------------------------
    def hold(self) -> None:
        """The session is closing: turns that end from now on wait for :meth:`finish`."""
        with self._lock:
            self._holding = True

    def finish(self) -> None:
        """Settle every open turn on what was heard; call once the workers stopped playing.

        Nothing more is generated or played for them, so each counts as generated and one that
        never ended counts as closed. Reports arriving later are ignored.
        """
        with self._lock:
            if self._finished:
                return
            self._holding = self._finished = True
            self._presenting = None
            for track in self._turns.values():
                track.generation_done = True
                track.outcome = track.outcome or TurnOutcome.CLOSED
            waiting = [tid for tid, track in self._turns.items() if not track.settled]
        for tid in waiting:
            self._settle(tid, final=True)

    # -- producers ------------------------------------------------------------------------
    def open_turn(self, turn_id: int, history_turn_id: str) -> None:
        with self._lock:
            if not self._finished:
                self._turn(int(turn_id)).history_turn_id = str(history_turn_id or "")

    def generation_done(self, turn_id: int) -> None:
        with self._lock:
            track = self._turns.get(int(turn_id))
            if track is None or track.generation_done:
                return
            track.generation_done = True
        self._settle_if_ready(int(turn_id))

    def note_clip(self, audio_path: str, text: str) -> None:
        """The voice stage synthesized ``audio_path`` from ``text``."""
        spoken = strip_voice_tone_tags(INLINE_VOICE_TAG_RE.sub("", str(text or ""))).strip()
        if not audio_path or not spoken:
            return
        with self._lock:
            self._clip_texts[str(audio_path)] = spoken
            self._clip_texts.move_to_end(str(audio_path))
            while len(self._clip_texts) > RECENT_CLIPS:
                self._clip_texts.popitem(last=False)

    def presenting(self, out: Any) -> None:
        """The presentation worker is about to show ``out``."""
        turn_id = getattr(out, "turn_id", None)
        dialog_id = str(getattr(out, "dialog_id", "") or "")
        if turn_id is None or not dialog_id or getattr(out, "session_epoch", None) is not None:
            self._presenting = None
            return
        self._finish_superseded_before(int(turn_id))
        audio_path = str(getattr(out, "audio_path", "") or "")
        with self._lock:
            track = self._turns.get(int(turn_id))
            if track is None or track.settled:
                self._presenting = None
                return
            key = SegmentKey(
                track.scope, int(turn_id), dialog_id, int(getattr(out, "segment_index", None) or 0),
            )
            text = self._clip_texts.pop(audio_path, "") if audio_path else ""
            self._presenting = key
        self.ledger.begin_segment(
            key,
            voice_expected=bool(audio_path),
            final=bool(getattr(out, "is_final_segment", True)),
            voice_failed=bool(getattr(out, "voice_failed", False)),
            spoken_text=text,
        )

    def presented(self, out: Any, *, interrupted: bool) -> None:
        key, self._presenting = self._presenting, None
        if key is not None and key.dialog_id == str(getattr(out, "dialog_id", "") or ""):
            self.ledger.end_segment(key, interrupted=interrupted)

    def skip_requested(self) -> None:
        self.ledger.request_skip(self._presenting)

    # -- playback attempts (``PlaybackObserver`` of the voice playback controller)
    def playback_requested(self, playback_id: str) -> None:
        key = self._presenting
        if key is not None:
            self.ledger.attempt_started(PlaybackAttemptRef(key, str(playback_id or "")))

    def playback_ended(self, playback_id: str, state: Any) -> None:
        self.ledger.attempt_ended(str(playback_id or ""), str(getattr(state, "value", state) or ""))

    def presentation_idle(self) -> None:
        self._finish_superseded_before(None)

    # -- turn lifecycle -------------------------------------------------------------------
    def _scope(self) -> SessionScope:
        session_id, branch_id = "", "main"
        scope_of = getattr(self._history, "history_scope", None)
        if callable(scope_of):
            try:
                session_id, branch_id = scope_of()
            except Exception:
                logger.debug("history scope unavailable", exc_info=True)
        epoch = getattr(getattr(self._service, "epoch", None), "current", None)
        return SessionScope(str(session_id or ""), str(branch_id or "main"), epoch() if callable(epoch) else 0)

    def _turn(self, turn_id: int) -> _Turn:
        track = self._turns.get(turn_id)
        if track is None:
            track = self._turns[turn_id] = _Turn(scope=self._scope())
            while len(self._turns) > RECENT_SETTLEMENTS:  # turns nobody ever finished generating
                self._turns.pop(next(iter(self._turns)))
        return track

    def _on_begin(self, turn: Any) -> None:
        with self._lock:
            if not self._finished:
                self._turn(int(turn.id))

    def _on_end(self, turn: Any, outcome: TurnOutcome) -> None:
        turn_id = int(turn.id)
        with self._lock:
            if self._finished:
                return
            track = self._turn(turn_id)
            track.outcome = outcome
            if getattr(getattr(turn, "generation_complete", None), "is_set", lambda: False)():
                track.generation_done = True
        if outcome is TurnOutcome.SUPERSEDED:
            self._settle(turn_id, final=False)
        else:
            self._settle_if_ready(turn_id)

    def _finish_superseded_before(self, turn_id: int | None) -> None:
        with self._lock:
            waiting = [
                tid for tid, track in self._turns.items()
                if track.outcome is TurnOutcome.SUPERSEDED and not track.settled
                and (turn_id is None or tid < turn_id)
            ]
        for tid in waiting:
            self._settle_if_ready(tid)

    def _settle_if_ready(self, turn_id: int) -> None:
        with self._lock:
            track = self._turns.get(turn_id)
            if track is None or track.settled or track.outcome is None or not track.generation_done:
                return
            if self._holding:  # ``finish`` settles it once playback has stopped
                return
            if track.outcome is TurnOutcome.SUPERSEDED and self._presenting_turn() == turn_id:
                return
        self._settle(turn_id, final=True)

    def _presenting_turn(self) -> int | None:
        key = self._presenting
        return key.turn_id if key is not None else None

    def _settle(self, turn_id: int, *, final: bool) -> None:
        with self._lock:
            track = self._turns.get(turn_id)
            if track is None or track.settled:
                return
            if final:
                track.settled = True
                self._turns.pop(turn_id, None)
            records = self.ledger.close_turn(turn_id) if final else self.ledger.turn_segments(turn_id)
            outcome = track.outcome
            history, history_turn_id, scope = self._history, track.history_turn_id, track.scope
        completed = outcome is TurnOutcome.COMPLETED
        segments = _segments_by_dialog(records)
        reply = None
        said_tail, unsaid = None, ()
        if history_turn_id and history is not None:
            def said(content: str, format_id: str | None) -> str:
                nonlocal said_tail, unsaid  # from the very view the said content is built from
                said_tail, unsaid = unsaid_reply_lines(
                    content, format_id=format_id, history_turn_id=history_turn_id,
                    segments=segments, completed=completed,
                )
                return rebuild_said_content(
                    content, format_id=format_id, history_turn_id=history_turn_id,
                    segments=segments, completed=completed,
                )

            try:
                reply = history.settle_pending_reply(history_turn_id, said, final=final)
            except Exception:
                logger.exception("playback settlement could not store the reply",
                                 extra={"event": "chat.playback.settle_failed"})
        result = TurnSettlement(
            session=scope,
            turn_id=turn_id,
            history_turn_id=history_turn_id,
            outcome=str(getattr(outcome, "value", outcome) or ""),
            segments=records,
            spoken_dialog_ids=tuple(d for d, segs in segments.items() if any(s.said for s in segs)),
            complete_dialog_ids=tuple(d for d, segs in segments.items() if said_line_text(segs) is None),
            said_content=getattr(reply, "said_content", None),
            reply_turn_seq=getattr(reply, "turn_seq", None),
            origin="chat" if history_turn_id else "external",
            provisional=not final,
            said_tail=said_tail if reply is not None else None,
            unsaid_lines=unsaid if reply is not None else (),
            reply_folded=bool(getattr(reply, "folded", False)),
        )
        with self._lock:
            if final:
                self._settled[turn_id] = result
                while len(self._settled) > RECENT_SETTLEMENTS:
                    self._settled.popitem(last=False)
            subscribers = tuple(self._subscribers)
        for callback in subscribers:
            try:
                callback(result)
            except Exception:
                logger.exception("playback settlement subscriber failed",
                                 extra={"event": "chat.playback.subscriber_failed"})


def _segments_by_dialog(records: tuple[SegmentRecord, ...]) -> dict[str, list[SaidSegment]]:
    grouped: dict[str, list[SaidSegment]] = {}
    for record in records:
        grouped.setdefault(record.key.dialog_id, []).append(
            SaidSegment(record.key.segment_index, record.said, record.final, record.spoken_text)
        )
    return grouped


__all__ = ["PlaybackSettlement", "SettlementListener"]
