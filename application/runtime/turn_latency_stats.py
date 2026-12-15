"""P50 and P95 of the latency records in chat process logs, with their sample counts.

The chat process writes one JSON object per line to ``logs/chat/<time>-<pid>.jsonl``.
Point this at the files of a measuring session::

    python -m application.runtime.turn_latency_stats logs/chat/20261215-*.jsonl

Only attributed records (``schema`` == :data:`~.turn_latency.LATENCY_SCHEMA`) are counted; records
of earlier builds are counted as ``legacy`` and left out. Samples are grouped by event, measured
field and group: ``cold`` (the process's first turn), ``warm`` (later turns) or ``unbound`` (work
bound to no known turn); turn and first-voice records add the turn's source, ``overlapped`` when
the turn began while the previous one was still presented, and for turn records the outcome
class (``completed``, ``cancelled``, ``failed`` or ``other``). Percentiles use the nearest-rank
method; a row with fewer than :data:`MIN_SAMPLES` samples is marked. The report also counts turn
outcomes and voice stops with and without a renderer receipt (the unreceipted ratio), and the
stage director's calls, timeouts and rejections and the line-order holds and misorders
(:mod:`~.turn_latency_counts`).
"""

from __future__ import annotations

import argparse
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import datetime
import glob
import json
import math
from pathlib import Path
import sys
from typing import Any

from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INTERRUPT_EVENT,
    LATENCY_SCHEMA,
    PLAYBACK_STOP_EVENT,
    STAGE_CUES_CALL_EVENT,
    STOP_ACK_EVENT,
    TTS_SEGMENT_EVENT,
    TTS_SYNTHESIS_MEASURE,
    TURN_EVENT,
)
from application.runtime.turn_latency_counts import COUNTED_EVENTS, MediaCounts, format_counts, summarize_counts

MEASURED_FIELDS: Mapping[str, tuple[str, ...]] = {
    TURN_EVENT: (
        "text_sent_to_first_line_ms",
        "asr_final_to_first_line_ms",
        "submit_to_first_token_ms",
        "submit_to_response_ms",
        "submit_to_first_item_ms",
        "submit_to_first_line_ms",
        "turn_ms",
    ),
    FIRST_VOICE_EVENT: (
        "text_sent_to_voice_ms",
        "asr_final_to_voice_ms",
        "submit_to_voice_ms",
        "submit_to_first_line_ms",
        "first_line_to_voice_ms",
        "play_request_to_voice_ms",
    ),
    STAGE_CUES_CALL_EVENT: ("duration_ms",),
    TTS_SEGMENT_EVENT: (TTS_SYNTHESIS_MEASURE,),
    INTERRUPT_EVENT: ("stop_dispatch_ms", "start_to_stop_ms", "interrupt_to_ack_ms"),
    STOP_ACK_EVENT: ("stop_to_ack_ms",),
}
LEGACY_EVENTS = frozenset(MEASURED_FIELDS) | {PLAYBACK_STOP_EVENT, "chat.latency.interrupt_ack"}
CANCELLED_OUTCOMES = frozenset({"expired", "interrupted", "closed"})
MIN_SAMPLES = 20
"""Fewer samples than this are too few for a P95 (one 20-round session gives 20 warm turns)."""


@dataclass(frozen=True, slots=True)
class LatencyRow:
    """Distribution of one measured field within one group."""

    event: str
    field: str
    group: str
    count: int
    p50_ms: float
    p95_ms: float
    min_ms: float
    max_ms: float


@dataclass(frozen=True, slots=True)
class StopSummary:
    """Voice stops the controller requested and how many a renderer receipt confirmed."""

    stops: int = 0
    voiced_stops: int = 0
    """Stops of a voice that had started playing."""
    acked: int = 0
    unreceipted: int = 0
    unreceipted_ratio: float | None = None


@dataclass(frozen=True, slots=True)
class LatencyReport:
    rows: tuple[LatencyRow, ...]
    span_seconds: float
    """Time between the first and the last timestamped log record read; divides a cost into a cost per hour."""
    outcomes: Mapping[str, int]
    """``stage_cues.call`` outcomes (ok / timeout / error) and their counts."""
    turns: Mapping[str, Mapping[str, int]] = field(default_factory=dict)
    """Turn outcomes by group (cold / warm, plus ``overlapped``)."""
    stops: StopSummary = field(default_factory=StopSummary)
    legacy_records: int = 0
    """Unattributed records of earlier builds, left out."""
    counts: MediaCounts = field(default_factory=MediaCounts)
    """Director calls, timeouts and rejections; line-order holds and misorders."""


def nearest_rank(values: Sequence[float], fraction: float) -> float:
    """The smallest value with at least ``fraction`` of ``values`` at or below it."""
    if not values:
        raise ValueError("no values")
    ordered = sorted(values)
    rank = max(1, math.ceil(fraction * len(ordered)))
    return ordered[min(rank, len(ordered)) - 1]


def parse_records(lines: Iterable[str]) -> Iterator[dict[str, Any]]:
    """JSON objects among ``lines``; anything else (console text, torn lines) is skipped."""
    for line in lines:
        text = line.strip()
        if not text.startswith("{"):
            continue
        try:
            record = json.loads(text)
        except ValueError:
            continue
        if isinstance(record, dict):
            yield record


def outcome_class(outcome: Any) -> str:
    name = str(outcome or "")
    if name == "completed":
        return "completed"
    if name in CANCELLED_OUTCOMES:
        return "cancelled"
    return "failed" if name == "failed" else "other"


def _temperature(record: Mapping[str, Any]) -> str:
    cold = record.get("cold_start")
    return "cold" if cold is True else "warm" if cold is False else "unbound"


def _group(record: Mapping[str, Any]) -> str:
    group = _temperature(record)
    event = record.get("event")
    if event in (FIRST_VOICE_EVENT, TURN_EVENT):
        group = f"{group}/{record.get('source') or 'user'}"
        if record.get("overlapped") is True:
            group += "/overlapped"
    if event == TURN_EVENT:
        group += f"/{outcome_class(record.get('outcome'))}"
    return group


def _timestamp(record: Mapping[str, Any]) -> float | None:
    raw = record.get("timestamp")
    if not isinstance(raw, str):
        return None
    try:
        return datetime.fromisoformat(raw).timestamp()
    except ValueError:
        return None


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _stops(records: Sequence[Mapping[str, Any]]) -> tuple[StopSummary, dict[str, float]]:
    """Stop counts, and ``interrupt_to_ack_ms`` of each interrupt's voice that a receipt confirmed."""
    stops = {str(r.get("playback_id")): r for r in records if r.get("event") == PLAYBACK_STOP_EVENT}
    acks = {str(r.get("playback_id")): r for r in records if r.get("event") == STOP_ACK_EVENT}
    acked = sum(1 for playback_id in stops if playback_id in acks)
    summary = StopSummary(
        stops=len(stops),
        voiced_stops=sum(1 for r in stops.values() if r.get("voice_started") is True),
        acked=acked,
        unreceipted=len(stops) - acked,
        unreceipted_ratio=round((len(stops) - acked) / len(stops), 3) if stops else None,
    )
    joined: dict[str, float] = {}
    for record in records:
        playback_id = str(record.get("playback_id") or "")
        if record.get("event") != INTERRUPT_EVENT or playback_id not in acks:
            continue
        start_to_stop = _number(record.get("start_to_stop_ms"))
        stop_to_ack = _number(acks[playback_id].get("stop_to_ack_ms"))
        if start_to_stop is not None and stop_to_ack is not None:
            joined[playback_id] = round(start_to_stop + stop_to_ack, 1)
    return summary, joined


def summarize_latency(records: Iterable[Mapping[str, Any]]) -> LatencyReport:
    """Group the latency fields of attributed ``records`` and compute their P50 and P95."""
    attributed: list[Mapping[str, Any]] = []
    counted: list[Mapping[str, Any]] = []
    legacy = 0
    first: float | None = None
    last: float | None = None
    for record in records:
        stamp = _timestamp(record)
        if stamp is not None:
            first = stamp if first is None else min(first, stamp)
            last = stamp if last is None else max(last, stamp)
        if record.get("event") in COUNTED_EVENTS:
            counted.append(record)
        if record.get("event") not in LEGACY_EVENTS:
            continue
        if record.get("schema") == LATENCY_SCHEMA:
            attributed.append(record)
        else:
            legacy += 1
    stops, interrupt_to_ack = _stops(attributed)
    samples: dict[tuple[str, str, str], list[float]] = {}
    outcomes: dict[str, int] = {}
    turns: dict[str, dict[str, int]] = {}
    for record in attributed:
        event = str(record.get("event"))
        if event == STAGE_CUES_CALL_EVENT:
            outcome = str(record.get("outcome") or "unknown")
            outcomes[outcome] = outcomes.get(outcome, 0) + 1
        if event == TURN_EVENT:
            key = _temperature(record) + ("/overlapped" if record.get("overlapped") is True else "")
            counts = turns.setdefault(key, {})
            outcome = str(record.get("outcome") or "unknown")
            counts[outcome] = counts.get(outcome, 0) + 1
        values = dict(record)
        if event == INTERRUPT_EVENT:
            values["interrupt_to_ack_ms"] = interrupt_to_ack.get(str(record.get("playback_id") or ""))
        group = _group(record)
        for name in MEASURED_FIELDS.get(event, ()):
            value = _number(values.get(name))
            if value is not None:
                samples.setdefault((event, name, group), []).append(value)
    rows = tuple(
        LatencyRow(
            event=event,
            field=name,
            group=group,
            count=len(values),
            p50_ms=round(nearest_rank(values, 0.5), 1),
            p95_ms=round(nearest_rank(values, 0.95), 1),
            min_ms=round(min(values), 1),
            max_ms=round(max(values), 1),
        )
        for (event, name, group), values in sorted(samples.items())
    )
    span = (last - first) if first is not None and last is not None else 0.0
    return LatencyReport(
        rows=rows,
        span_seconds=round(span, 1),
        outcomes=dict(sorted(outcomes.items())),
        turns={key: dict(sorted(counts.items())) for key, counts in sorted(turns.items())},
        stops=stops,
        legacy_records=legacy,
        counts=summarize_counts(counted),
    )


def _table(header: Sequence[str], body: Sequence[Sequence[str]]) -> list[str]:
    table = [tuple(header)] + [tuple(line) for line in body]
    widths = [max(len(line[index]) for line in table) for index in range(len(header))]
    return ["  ".join(cell.ljust(width) for cell, width in zip(line, widths)).rstrip() for line in table]


def format_report(report: LatencyReport) -> str:
    """Plain-text tables of ``report``."""
    body = [
        (
            row.event, row.field, row.group, str(row.count) + ("*" if row.count < MIN_SAMPLES else ""),
            f"{row.p50_ms:.1f}", f"{row.p95_ms:.1f}", f"{row.min_ms:.1f}", f"{row.max_ms:.1f}",
        )
        for row in report.rows
    ]
    lines = _table(("event", "field", "group", "n", "p50_ms", "p95_ms", "min_ms", "max_ms"), body)
    lines.append(f"* fewer than {MIN_SAMPLES} samples: the P95 is not reliable")
    for group, counts in report.turns.items():
        total = sum(counts.values())
        failed = counts.get("failed", 0)
        cancelled = sum(count for name, count in counts.items() if name in CANCELLED_OUTCOMES)
        detail = ", ".join(f"{name}={count}" for name, count in counts.items())
        lines.append(
            f"turns {group}: n={total} ({detail}); failed {failed / total:.1%}, cancelled {cancelled / total:.1%}"
        )
    stops = report.stops
    ratio = "n/a" if stops.unreceipted_ratio is None else f"{stops.unreceipted_ratio:.1%}"
    lines.append(
        f"voice stops: {stops.stops} ({stops.voiced_stops} after the voice started); "
        f"confirmed by a receipt {stops.acked}, unreceipted {stops.unreceipted} ({ratio})"
    )
    lines.append(f"log span: {report.span_seconds / 3600.0:.3f} h ({report.span_seconds:.0f} s)")
    if report.outcomes:
        lines.append(
            "stage_cues outcomes: " + ", ".join(f"{name}={count}" for name, count in report.outcomes.items())
        )
    lines.extend(format_counts(report.counts))
    if report.legacy_records:
        lines.append(f"left out: {report.legacy_records} unattributed records of an earlier build")
    return "\n".join(lines)


def _expand(patterns: Sequence[str]) -> list[Path]:
    paths: list[Path] = []
    for pattern in patterns:
        matches = sorted(glob.glob(pattern)) if glob.has_magic(pattern) else [pattern]
        paths.extend(Path(match) for match in matches)
    return paths


def _read_lines(paths: Sequence[Path]) -> Iterator[str]:
    for path in paths:
        with path.open(encoding="utf-8", errors="replace") as stream:
            yield from stream


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="P50 and P95 of the latency records in chat JSONL logs.")
    parser.add_argument("logs", nargs="+", help="chat JSONL log files or glob patterns")
    parser.add_argument("--json", action="store_true", help="print JSON instead of tables")
    args = parser.parse_args(argv)
    paths = _expand(args.logs)
    if not paths:
        parser.error("no log file matched")
    report = summarize_latency(parse_records(_read_lines(paths)))
    if args.json:
        payload = {
            "rows": [asdict(row) for row in report.rows],
            "min_samples": MIN_SAMPLES,
            "turns": {key: dict(counts) for key, counts in report.turns.items()},
            "stops": asdict(report.stops),
            "span_seconds": report.span_seconds,
            "stage_cues_outcomes": dict(report.outcomes),
            "legacy_records": report.legacy_records,
            "media_counts": asdict(report.counts),
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(format_report(report))
    return 0


__all__ = [
    "LatencyReport",
    "LatencyRow",
    "MEASURED_FIELDS",
    "MIN_SAMPLES",
    "StopSummary",
    "format_report",
    "main",
    "nearest_rank",
    "outcome_class",
    "parse_records",
    "summarize_latency",
]


if __name__ == "__main__":
    sys.exit(main())
