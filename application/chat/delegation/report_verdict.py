"""Did the user hear a task report turn? Judged from its settlement, its outcome or the history.

* ``HEARD``: every line it showed was said and the turn ran to its end.
* ``PARTIAL``: some of it was said before it was cut off.
* ``UNHEARD``: it was stopped (interrupted, expired, closed) before anything was said.
* ``FAILED``: it ended without saying anything (an error, a silent or rejected turn).

The settlement (phase 3) is the authority when playback is wired; without it the turn outcome
stands in. After a restart only the stored reply of the turn remains: its playback marks say
whether it was heard, and a reply that is missing or still pending was not.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from enum import Enum
from typing import Any

from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.playback_marks import PLAYBACK_PENDING, PLAYBACK_SPOKEN
from core.messaging.playback_ledger import TurnSettlement
from core.messaging.turn_lifecycle import TurnOutcome


class Verdict(str, Enum):
    HEARD = "heard"
    PARTIAL = "partial"
    UNHEARD = "unheard"
    FAILED = "failed"


_STOPPED = frozenset({"expired", "interrupted", "closed"})
_RAN_TO_END = frozenset({"completed", "superseded"})


def _outcome_name(outcome: object) -> str:
    return str(getattr(outcome, "value", outcome) or "")


def judge_outcome(outcome: TurnOutcome | str) -> Verdict:
    """Without a settlement: a turn that ran to its end was heard."""
    name = _outcome_name(outcome)
    if name in _RAN_TO_END:
        return Verdict.HEARD
    return Verdict.UNHEARD if name in _STOPPED else Verdict.FAILED


def judge_settlement(settlement: TurnSettlement) -> Verdict:
    outcome = _outcome_name(settlement.outcome)
    said = settlement.said_content
    said_any = bool(settlement.spoken_dialog_ids) and (said is None or bool(str(said).strip()))
    if not said_any:
        return Verdict.UNHEARD if outcome in _STOPPED or outcome == "superseded" else Verdict.FAILED
    if outcome in _RAN_TO_END and all(segment.said for segment in settlement.segments):
        return Verdict.HEARD
    return Verdict.PARTIAL


def judge_history(messages: Iterable[Mapping[str, Any] | Any], history_turn_id: str) -> Verdict:
    """After a restart: what the stored reply of ``history_turn_id`` says was heard."""
    target = str(history_turn_id or "").strip()
    reply = None
    if target:
        for message in messages:
            if (
                isinstance(message, Mapping)
                and message.get("role") == "assistant"
                and message.get(CHAT_TURN_ID) == target
            ):
                reply = message
    if reply is None:
        return Verdict.UNHEARD
    if PLAYBACK_SPOKEN in reply:
        return Verdict.PARTIAL if str(reply.get(PLAYBACK_SPOKEN) or "").strip() else Verdict.UNHEARD
    return Verdict.UNHEARD if reply.get(PLAYBACK_PENDING) else Verdict.HEARD


__all__ = ["Verdict", "judge_history", "judge_outcome", "judge_settlement"]
