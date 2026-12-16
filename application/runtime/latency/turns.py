"""The marks of each turn, kept by its ``TurnHandle.id``, and the durations its records name.

What a duration is measured from is part of its name, so that no figure passes for another:

* the user's input: ``input_sent_to_*`` from the moment typed text was submitted, ``asr_final_to_*``
  from the moment speech recognition committed its final text. The recognizers report neither the
  start nor the end of speech, so time spent speaking and waiting for the final text is not in
  any figure. An input is attributed only when exactly one was waiting when its turn began
  (``pending_inputs``); with several (batched or queued input) none is guessed;
* the model: ``submit_to_first_chunk_ms`` to the first streamed chunk (reasoning included), or
  ``submit_to_answer_ms`` to the whole response when the request does not stream;
* the reply: ``submit_to_first_item_ms`` to the first dialog item, which may be a stage direction
  (scene, CG, music, options; ``first_item_is_line`` says which), and ``submit_to_first_line_ms``
  to the first character or narration line;
* the stage: ``submit_to_first_present_ms`` to the first line the stage shows, voiced or not (the
  only figure for what the user waits for when speech is off).

The log redacts every field whose name holds a word such as ``text``, ``token`` or ``response``
(:mod:`sdk.logging.redaction`), numbers included, so no name here uses one.

A turn ends once, with one of the ``TURN_*`` outcomes. ``voiced`` in its record says whether a
voice of the turn had started by then.

Pure bookkeeping under the caller's lock: no clock, no logging.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from core.messaging.dialog_tokens import SYSTEM_UI_SKIP, normalize_character_name

USER_SOURCE = "user"
"""Source of a turn that answers the user's own input."""

TURN_COMPLETED = "completed"
"""Everything the turn produced was presented."""
TURN_INTERRUPTED = "interrupted"
"""The user (or a newer input) cancelled it."""
TURN_FAILED = "failed"
"""The model request failed or its answer held no dialog."""
TURN_SUPERSEDED = "superseded"
"""A newer turn began before this one was fully presented."""

INPUT_KIND_TEXT = "text"
INPUT_KIND_VOICE = "voice"
INPUT_BASIS = {INPUT_KIND_TEXT: "input_sent", INPUT_KIND_VOICE: "asr_final"}
"""What an input duration is measured from, by input kind (the prefix of its field names)."""
MAX_PENDING_INPUTS = 16


def milliseconds(seconds: float) -> float:
    """Non-negative duration in milliseconds, rounded to 0.1 ms."""
    return round(max(0.0, float(seconds)) * 1000.0, 1)


def since(start: float | None, end: float | None) -> float | None:
    return None if start is None or end is None else milliseconds(end - start)


def is_line(item: Any) -> bool:
    """A character's or the narrator's line; stage directions (scene, CG, music, options...) are not."""
    return normalize_character_name(str(getattr(item, "name", "") or "")) not in SYSTEM_UI_SKIP


@dataclass(slots=True)
class TurnMarks:
    turn_id: int
    seq: int
    source: str
    overlapped: bool
    began_at: float
    input_kind: str = ""
    input_at: float | None = None
    pending_inputs: int = 0
    streamed: bool | None = None
    submitted_at: float | None = None
    first_token_at: float | None = None
    first_item_at: float | None = None
    first_item_is_line: bool | None = None
    first_line_at: float | None = None
    first_present_at: float | None = None
    voiced: bool = False
    ended: bool = False

    @property
    def input_basis(self) -> str:
        return INPUT_BASIS.get(self.input_kind, "") if self.input_at is not None else ""

    def bind_input(self, pending: list[tuple[str, float]], now: float, max_age: float) -> None:
        """Take the user's input if exactly one fresh one was waiting for this turn."""
        fresh = [mark for mark in pending if now - mark[1] <= max_age]
        self.pending_inputs = len(fresh)
        if len(fresh) == 1:
            self.input_kind, self.input_at = fresh[0]

    def submitted(self, now: float, streamed: bool) -> None:
        if self.submitted_at is None:
            self.submitted_at = now
            self.streamed = bool(streamed)

    def first_token(self, now: float) -> None:
        if self.submitted_at is not None and self.first_token_at is None:
            self.first_token_at = now

    def dialog_item(self, now: float, line: bool) -> None:
        if self.submitted_at is None:
            return
        if self.first_item_at is None:
            self.first_item_at, self.first_item_is_line = now, line
        if line and self.first_line_at is None:
            self.first_line_at = now

    def first_present(self, now: float) -> None:
        if self.submitted_at is not None and self.first_present_at is None:
            self.first_present_at = now

    def _fields(self) -> dict[str, Any]:
        return {
            "source": self.source,
            "input_kind": self.input_kind,
            "input_basis": self.input_basis,
            "pending_inputs": self.pending_inputs,
            "overlapped": self.overlapped,
            "streamed": self.streamed,
        }

    def first_voice_fields(self, now: float) -> dict[str, Any]:
        fields = self._fields()
        if self.input_basis:
            fields[f"{self.input_basis}_to_voice_ms"] = since(self.input_at, now)
        fields["submit_to_voice_ms"] = since(self.submitted_at, now)
        fields["submit_to_first_line_ms"] = since(self.submitted_at, self.first_line_at)
        fields["first_line_to_voice_ms"] = since(self.first_line_at, now)
        return fields

    def turn_fields(self, now: float, outcome: str) -> dict[str, Any]:
        fields = self._fields()
        fields.update(outcome=outcome, voiced=self.voiced, turn_ms=since(self.began_at, now))
        if self.streamed is not None:
            model = "submit_to_first_chunk_ms" if self.streamed else "submit_to_answer_ms"
            fields[model] = since(self.submitted_at, self.first_token_at)
        fields["submit_to_first_item_ms"] = since(self.submitted_at, self.first_item_at)
        fields["first_item_is_line"] = self.first_item_is_line
        fields["submit_to_first_line_ms"] = since(self.submitted_at, self.first_line_at)
        fields["submit_to_first_present_ms"] = since(self.submitted_at, self.first_present_at)
        if self.input_basis:
            fields[f"{self.input_basis}_to_first_line_ms"] = since(self.input_at, self.first_line_at)
            fields[f"{self.input_basis}_to_first_present_ms"] = since(self.input_at, self.first_present_at)
        return fields


__all__ = [
    "INPUT_BASIS",
    "INPUT_KIND_TEXT",
    "INPUT_KIND_VOICE",
    "MAX_PENDING_INPUTS",
    "TURN_COMPLETED",
    "TURN_FAILED",
    "TURN_INTERRUPTED",
    "TURN_SUPERSEDED",
    "TurnMarks",
    "USER_SOURCE",
    "is_line",
    "milliseconds",
    "since",
]
