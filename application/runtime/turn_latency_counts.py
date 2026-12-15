"""Counts beside the latency percentiles: what the stage director did and how line order went.

Read from the same attributed records as :mod:`~.turn_latency_stats` (``schema`` ==
:data:`~.turn_latency.LATENCY_SCHEMA`):

* director calls: each request sent (``stage_cues.call``) by outcome, the timeouts among them;
  requests not sent because the per-route cap was full (``stage_cues.busy``); parts of answers
  that were rejected (``stage_cues.bad_json``, ``stage_cues.text_rejected``,
  ``stage_cues.sprite_rejected`` by reason); lines that went without the director
  (``stage_cues.skipped`` by reason) and how often the timeout breaker opened;
* line order: items whose output waited for an earlier item (``chat.order.held``, the normal
  reordering of the two-stage media worker) and, apart from them, outputs presented out of item
  order (``chat.order.misordered``), which should stay 0.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from application.runtime.line_order import ORDER_HELD_EVENT, ORDER_MISORDERED_EVENT
from application.runtime.turn_latency import LATENCY_SCHEMA, STAGE_CUES_CALL_EVENT

DIRECTOR_BUSY_EVENT = "stage_cues.busy"
DIRECTOR_SKIPPED_EVENT = "stage_cues.skipped"
DIRECTOR_CIRCUIT_OPEN_EVENT = "stage_cues.circuit_open"
REJECTED_EVENTS: Mapping[str, str] = {
    "stage_cues.bad_json": "bad_json",
    "stage_cues.text_rejected": "text",
    "stage_cues.sprite_rejected": "sprite",
}
TIMED_OUT = "timeout"
COUNTED_EVENTS = frozenset(
    {
        STAGE_CUES_CALL_EVENT,
        DIRECTOR_BUSY_EVENT,
        DIRECTOR_SKIPPED_EVENT,
        DIRECTOR_CIRCUIT_OPEN_EVENT,
        ORDER_HELD_EVENT,
        ORDER_MISORDERED_EVENT,
        *REJECTED_EVENTS,
    }
)


@dataclass(frozen=True, slots=True)
class MediaCounts:
    director_calls: int = 0
    """Requests sent to the stage director."""
    director_outcomes: Mapping[str, int] = field(default_factory=dict)
    director_timeouts: int = 0
    director_not_sent: int = 0
    """Requests not sent: the route already had its cap of requests in flight."""
    director_rejected: Mapping[str, int] = field(default_factory=dict)
    """Rejected parts of answers by kind (``bad_json``, ``text``, ``sprite_<reason>``)."""
    director_skipped: Mapping[str, int] = field(default_factory=dict)
    """Lines that went without the director, by reason."""
    circuit_opened: int = 0
    held_items: int = 0
    """Items whose output waited for an earlier item (reordering, not an error)."""
    held_outputs: int = 0
    held_ms_max: float | None = None
    misordered: int = 0
    """Outputs presented out of item order; should be 0."""


def _bump(counts: dict[str, int], key: str) -> None:
    counts[key] = counts.get(key, 0) + 1


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def summarize_counts(records: Iterable[Mapping[str, Any]]) -> MediaCounts:
    """Count the attributed director and line-order records among ``records``."""
    outcomes: dict[str, int] = {}
    rejected: dict[str, int] = {}
    skipped: dict[str, int] = {}
    totals = {"busy": 0, "circuit": 0, "held": 0, "held_outputs": 0, "misordered": 0}
    held_max: float | None = None
    for record in records:
        event = record.get("event")
        if event not in COUNTED_EVENTS or record.get("schema") != LATENCY_SCHEMA:
            continue
        if event == STAGE_CUES_CALL_EVENT:
            _bump(outcomes, str(record.get("outcome") or "unknown"))
        elif event == DIRECTOR_BUSY_EVENT:
            totals["busy"] += 1
        elif event == DIRECTOR_SKIPPED_EVENT:
            _bump(skipped, str(record.get("reason") or "unknown"))
        elif event == DIRECTOR_CIRCUIT_OPEN_EVENT:
            totals["circuit"] += 1
        elif event == ORDER_HELD_EVENT:
            totals["held"] += 1
            totals["held_outputs"] += int(_number(record.get("outputs")) or 0)
            waited = _number(record.get("held_ms"))
            if waited is not None:
                held_max = waited if held_max is None else max(held_max, waited)
        elif event == ORDER_MISORDERED_EVENT:
            totals["misordered"] += 1
        else:
            kind = REJECTED_EVENTS[str(event)]
            reason = str(record.get("reason") or "")
            _bump(rejected, f"{kind}_{reason}" if kind == "sprite" and reason else kind)
    return MediaCounts(
        director_calls=sum(outcomes.values()),
        director_outcomes=dict(sorted(outcomes.items())),
        director_timeouts=outcomes.get(TIMED_OUT, 0),
        director_not_sent=totals["busy"],
        director_rejected=dict(sorted(rejected.items())),
        director_skipped=dict(sorted(skipped.items())),
        circuit_opened=totals["circuit"],
        held_items=totals["held"],
        held_outputs=totals["held_outputs"],
        held_ms_max=held_max,
        misordered=totals["misordered"],
    )


def _detail(counts: Mapping[str, int]) -> str:
    return f" ({', '.join(f'{name}={count}' for name, count in counts.items())})" if counts else ""


def format_counts(counts: MediaCounts) -> list[str]:
    """Two lines of plain text: the director, then line order."""
    rejected = sum(counts.director_rejected.values())
    skipped = sum(counts.director_skipped.values())
    longest = "n/a" if counts.held_ms_max is None else f"{counts.held_ms_max:.1f} ms"
    return [
        f"director: calls {counts.director_calls}{_detail(counts.director_outcomes)}; "
        f"timeouts {counts.director_timeouts}; not sent (cap full) {counts.director_not_sent}; "
        f"rejected {rejected}{_detail(counts.director_rejected)}; "
        f"skipped {skipped}{_detail(counts.director_skipped)}; breaker opened {counts.circuit_opened}",
        f"line order: held {counts.held_items} items ({counts.held_outputs} outputs, longest wait {longest}); "
        f"misordered {counts.misordered}",
    ]


__all__ = ["COUNTED_EVENTS", "MediaCounts", "format_counts", "summarize_counts"]
