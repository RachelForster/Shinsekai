"""Latency marks for the chat pipeline (a performance baseline).

A process-wide probe notes when the user's input was committed, when the turn went to the model,
when the model's first chunk, the turn's first dialog item and its first line came out, when the
first line reached the stage and when the first voice clip started playing; when an interrupt was
dispatched, which voice it stopped and, if the renderer confirms it, when that voice stopped. Each
finished measurement becomes one structured log record whose ``event`` is one of the ``*_EVENT``
names below (a turn also gets one ``chat.latency.turn`` record when it ends, with its outcome), next
to the timing of each stage director request and synthesized speech clip. What each duration is measured from is in its field name (see
:mod:`application.runtime.latency.turns`); a speech clip is timed whole
(:data:`TTS_SYNTHESIS_MEASURE`).

Every record names the turn and dialog item it measures, bound when the measured work runs
(:mod:`application.runtime.latency.scope`), never read afterwards from "the turn in progress":

* the marks of a turn are kept per turn id;
* the timing of a speech clip carries the turn and dialog item it was made for;
* a voice playback attempt is bound by its ``playbackId`` to the output that requested it, and its
  start, its stop and the receipt confirming the stop count for that attempt only
  (:mod:`application.runtime.latency.attempts`). A stop no receipt confirms leaves a
  ``playback_stop`` record without a ``stop_ack``.

``cold_start`` is true for the first turn this process runs (connections, models and caches are
still cold); later turns are the continuous-conversation sample; work bound to no known turn has
``null`` for both. Nothing here changes what the pipeline does: every method is cheap and
thread-safe. Records hold identifiers, durations and lengths, never what was said, typed or shown.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
import threading
import time
from typing import Any

from core.messaging.turn_lifecycle import TurnOutcome
from sdk.logging import get_logger

from .attempts import PlaybackAttempt, PlaybackAttempts
from .scope import TimingIdentity, current_timing_identity
from .turns import (
    INPUT_KIND_TEXT,
    INPUT_KIND_VOICE,
    MAX_PENDING_INPUTS,
    USER_SOURCE,
    TurnMarks,
    is_line,
    milliseconds,
    since,
)

logger = get_logger(__name__)

LATENCY_SCHEMA = 1
"""Version of the record layout; raised when a field changes meaning, so statistics never mix them."""

FIRST_VOICE_EVENT = "chat.latency.first_voice"
TURN_EVENT = "chat.latency.turn"
INTERRUPT_EVENT = "chat.latency.interrupt"
PLAYBACK_STOP_EVENT = "chat.latency.playback_stop"
STOP_ACK_EVENT = "chat.latency.stop_ack"
STAGE_CUES_CALL_EVENT = "stage_cues.call"
TTS_SEGMENT_EVENT = "tts.segment.synthesized"

TTS_SYNTHESIS_MEASURE = "whole_synthesis_ms"
"""A speech clip is timed from request to the finished audio file: the adapters return whole files
and report no first packet, so this is never a time to first audio."""

USER_INPUT_MAX_AGE_SECONDS = 300.0
"""A user input mark older than this when its turn starts is dropped (batching waits at most 120 s)."""
STOP_ACK_WINDOW_SECONDS = 30.0
"""A receipt later than this after its attempt's stop request does not confirm the stop."""
RECENT_TURNS = 64
"""Turns whose marks are kept for timings that arrive after a newer turn began."""


class TurnLatencyProbe:
    """Collects the marks of recent turns and playback attempts and logs each measurement."""

    def __init__(self, *, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._seq = 0
        self._turns: OrderedDict[int, TurnMarks] = OrderedDict()
        self._pending_inputs: list[tuple[str, float]] = []
        self._attempts = PlaybackAttempts()

    # -- turns (see the turns module for what each duration is measured from) ---------------
    def mark_user_input(self, kind: str = INPUT_KIND_TEXT) -> None:
        """Typed text was submitted, or speech recognition committed its final text."""
        now = self._clock()
        with self._lock:
            self._pending_inputs.append((str(kind or INPUT_KIND_TEXT), now))
            del self._pending_inputs[:-MAX_PENDING_INPUTS]

    def begin_turn(self, turn_id: int, *, source: str, overlapped: bool = False) -> None:
        """A turn was admitted. ``overlapped``: the previous turn was still being presented."""
        now = self._clock()
        normalized = str(source or USER_SOURCE).strip() or USER_SOURCE
        with self._lock:
            self._seq += 1
            marks = TurnMarks(int(turn_id), self._seq, normalized, bool(overlapped), now)
            if normalized == USER_SOURCE:
                marks.bind_input(self._pending_inputs, now, USER_INPUT_MAX_AGE_SECONDS)
                self._pending_inputs.clear()
            self._turns[marks.turn_id] = marks
            self._turns.move_to_end(marks.turn_id)
            while len(self._turns) > RECENT_TURNS:
                self._turns.popitem(last=False)

    def mark_submitted(self, turn_id: int, *, streamed: bool = False) -> None:
        """The turn's request is about to go to the model; ``streamed``: it answers chunk by chunk."""
        self._mark(turn_id, lambda marks, now: marks.submitted(now, streamed))

    def mark_first_token(self, turn_id: int) -> None:
        """A chunk of the model's answer arrived (the whole answer when it does not stream)."""
        self._mark(turn_id, lambda marks, now: marks.first_token(now))

    def mark_dialog_item(self, turn_id: int, item: Any) -> None:
        """A dialog item of the turn was handed to the media stage: a line or a stage direction."""
        line = is_line(item)
        self._mark(turn_id, lambda marks, now: marks.dialog_item(now, line))

    def mark_first_present(self) -> None:
        """A line reached the stage; it belongs to the output whose timing scope is open."""
        turn_id = current_timing_identity().turn_id
        if turn_id is not None:
            self._mark(turn_id, lambda marks, now: marks.first_present(now))

    def turn_ended(self, turn: Any, outcome: TurnOutcome) -> None:
        """``ChatTurnService`` ended ``turn``: one record per turn this probe began."""
        now = self._clock()
        with self._lock:
            marks = self._turns.get(int(turn.id))
            if marks is None or marks.ended_at is not None:
                return
            marks.ended_at = now
            record = {
                "event": TURN_EVENT,
                **self._tags_locked(TimingIdentity(turn_id=marks.turn_id)),
                **marks.turn_fields(now, outcome.value),
            }
        logger.info("Turn ended", extra=record)

    def interrupted(self, turn_id: int, dispatch_seconds: float) -> None:
        """``ChatTurnService`` finished dispatching an interrupt of ``turn_id`` after ``dispatch_seconds``.

        The voice whose stop that dispatch requested is linked to it here; the receipt that later
        confirms the stop is paired with that voice's own stop request, never with this interrupt
        by its order.
        """
        now = self._clock()
        dispatch = max(0.0, float(dispatch_seconds))
        started = now - dispatch
        with self._lock:
            stopped = self._attempts.link_interrupt(started, now)
            marks = self._turns.get(int(turn_id))
            # The interrupt itself has ended the turn by now; only an earlier end means it was idle.
            was_open = marks is not None and (marks.ended_at is None or marks.ended_at >= started)
            phase = "speaking" if stopped else "generating" if was_open else "idle"
            tags = self._tags_locked(TimingIdentity(turn_id=int(turn_id)))
        voice = stopped[0] if stopped else None
        logger.info(
            "Turn interrupted",
            extra={
                "event": INTERRUPT_EVENT,
                **tags,
                "phase": phase,
                "stop_dispatch_ms": milliseconds(dispatch),
                "playback_id": voice.playback_id if voice is not None else "",
                "start_to_stop_ms": since(started, voice.stop_requested_at) if voice is not None else None,
            },
        )

    # -- playback attempts (``PlaybackObserver`` of the voice playback controller) ----------
    def playback_requested(self, playback_id: str) -> None:
        """A play request is about to go out; it belongs to the output whose timing scope is open."""
        identity = current_timing_identity()
        now = self._clock()
        with self._lock:
            self._attempts.requested(str(playback_id or ""), identity, now)

    def playback_receipt(self, playback_id: str, state: Any, live: bool) -> None:
        """A receipt of the attempt's own renderer; ``live``: for the attempt still playing."""
        now = self._clock()
        name = str(getattr(state, "value", state) or "")
        record: dict[str, Any] | None = None
        with self._lock:
            if name == "started":
                attempt = self._attempts.started(str(playback_id or ""), now) if live else None
                record = self._first_voice_locked(attempt, now) if attempt is not None else None
            else:
                attempt = self._attempts.stop_confirmed(str(playback_id or ""), name, now, STOP_ACK_WINDOW_SECONDS)
                if attempt is not None:
                    record = {
                        "event": STOP_ACK_EVENT,
                        **self._attempt_tags_locked(attempt),
                        "state": name,
                        "stop_to_ack_ms": since(attempt.stop_requested_at, now),
                    }
        if record is None:
            return
        if record["event"] == FIRST_VOICE_EVENT:
            logger.info("First voice of the turn started", extra=record)
        else:
            logger.info("Stopped voice confirmed by the renderer", extra=record)

    def playback_stop_requested(self, playback_id: str) -> None:
        """The controller is stopping an attempt (an interrupt, a skip or a shutdown)."""
        now = self._clock()
        with self._lock:
            attempt = self._attempts.stop_requested(str(playback_id or ""), now)
            record = None if attempt is None else {
                "event": PLAYBACK_STOP_EVENT,
                **self._attempt_tags_locked(attempt),
                "voice_started": attempt.started_at is not None,
            }
        if record is not None:
            logger.info("Voice playback stop requested", extra=record)

    # -- tags -------------------------------------------------------------------------------
    def tags_for(self, identity: TimingIdentity) -> dict[str, Any]:
        """Identifiers, ``turn_seq`` and ``cold_start`` of the turn ``identity`` belongs to."""
        with self._lock:
            return self._tags_locked(identity)

    def reset(self) -> None:
        """Forget every mark (tests; a fresh process starts reset)."""
        with self._lock:
            self._seq = 0
            self._turns.clear()
            self._pending_inputs.clear()
            self._attempts.clear()

    def _mark(self, turn_id: int, apply: Callable[[TurnMarks, float], None]) -> None:
        now = self._clock()
        with self._lock:
            marks = self._turns.get(int(turn_id))
            if marks is not None:
                apply(marks, now)

    def _tags_locked(self, identity: TimingIdentity) -> dict[str, Any]:
        marks = self._turns.get(identity.turn_id) if identity.turn_id is not None else None
        return {
            "schema": LATENCY_SCHEMA,
            **identity.fields(),
            "turn_seq": marks.seq if marks is not None else None,
            "cold_start": marks.seq == 1 if marks is not None else None,
        }

    def _attempt_tags_locked(self, attempt: PlaybackAttempt) -> dict[str, Any]:
        return {**self._tags_locked(attempt.identity), "playback_id": attempt.playback_id}

    def _first_voice_locked(self, attempt: PlaybackAttempt, now: float) -> dict[str, Any] | None:
        """The first-voice record of the attempt's own turn, the first time one of its voices starts."""
        turn_id = attempt.identity.turn_id
        marks = self._turns.get(turn_id) if turn_id is not None else None
        if marks is None or marks.voiced or marks.submitted_at is None:
            return None
        marks.voiced = True
        return {
            "event": FIRST_VOICE_EVENT,
            **self._attempt_tags_locked(attempt),
            **marks.first_voice_fields(now),
            "play_request_to_voice_ms": since(attempt.requested_at, now),
        }


latency_probe = TurnLatencyProbe()
"""The probe of this process; a chat process runs one session."""


def log_timed_call(event: str, seconds: float, *, measure: str = "duration_ms", **fields: Any) -> None:
    """Log one timed call (a stage director request, a synthesized speech clip); never raises.

    The record is attributed to the dialog item whose :func:`~.scope.timing_scope` is open around
    the call; ``measure`` names the duration field.
    """
    try:
        tags = latency_probe.tags_for(current_timing_identity())
        record = {"event": event, measure: milliseconds(seconds), **tags, **fields}
        logger.info("%s took %.0f ms", event, record[measure], extra=record)
    except Exception:  # noqa: BLE001 - timing must never break the call it measures
        logger.debug("Could not log a timed call", exc_info=True)


def counted(event: str, *, identity: TimingIdentity | None = None, **fields: Any) -> dict[str, Any]:
    """``extra`` of a log record the statistics count: ``event``, the item's identity tags, ``fields``.

    ``identity`` defaults to the dialog item whose timing scope is open; never raises.
    """
    try:
        tags = latency_probe.tags_for(identity if identity is not None else current_timing_identity())
    except Exception:  # noqa: BLE001 - a count must never break the work it counts
        tags = {}
    return {"event": event, **tags, **fields}


__all__ = [
    "FIRST_VOICE_EVENT",
    "INPUT_KIND_TEXT",
    "INPUT_KIND_VOICE",
    "INTERRUPT_EVENT",
    "LATENCY_SCHEMA",
    "PLAYBACK_STOP_EVENT",
    "STAGE_CUES_CALL_EVENT",
    "STOP_ACK_EVENT",
    "STOP_ACK_WINDOW_SECONDS",
    "TTS_SEGMENT_EVENT",
    "TTS_SYNTHESIS_MEASURE",
    "TURN_EVENT",
    "TurnLatencyProbe",
    "counted",
    "latency_probe",
    "log_timed_call",
    "milliseconds",
]
