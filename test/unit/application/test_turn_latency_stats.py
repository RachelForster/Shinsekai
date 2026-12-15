"""P50 / P95 summary of the attributed latency records in chat JSONL logs."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INTERRUPT_EVENT,
    LATENCY_SCHEMA,
    PLAYBACK_STOP_EVENT,
    STAGE_CUES_CALL_EVENT,
    STOP_ACK_EVENT,
    TTS_SEGMENT_EVENT,
    TURN_EVENT,
)
from application.runtime.turn_latency_stats import (
    format_report,
    main,
    nearest_rank,
    parse_records,
    summarize_latency,
)

pytestmark = pytest.mark.unit
V = {"schema": LATENCY_SCHEMA}


def _voice(ms: float, *, cold: bool | None = False, overlapped: bool = False, source: str = "user") -> dict:
    record = {**V, "event": FIRST_VOICE_EVENT, "cold_start": cold, "overlapped": overlapped, "source": source}
    record["submit_to_voice_ms"] = ms - 100
    if source == "user":
        record["text_sent_to_voice_ms"] = ms
    return record


def _turn(outcome: str, *, cold: bool = False, overlapped: bool = False, first_line: float = 900.0) -> dict:
    return {
        **V, "event": TURN_EVENT, "cold_start": cold, "overlapped": overlapped, "source": "user",
        "outcome": outcome, "submit_to_first_line_ms": first_line, "submit_to_first_token_ms": 300.0,
    }


def _row(report, event: str, field: str, group: str):
    [row] = [row for row in report.rows if (row.event, row.field, row.group) == (event, field, group)]
    return row


def test_nearest_rank_percentiles() -> None:
    values = list(range(1, 21))
    assert nearest_rank(values, 0.95) == 19
    assert nearest_rank(values, 0.5) == 10
    assert nearest_rank([7.0], 0.95) == 7.0
    with pytest.raises(ValueError):
        nearest_rank([], 0.95)


def test_cold_warm_unbound_source_and_overlapped_samples_are_separate_groups() -> None:
    records = [_voice(3000, cold=True)] + [_voice(1000 + 100 * n) for n in range(20)]
    records += [_voice(800, source="plugin_prompt"), _voice(50, overlapped=True), _voice(70, cold=None)]

    report = summarize_latency(records)

    cold = _row(report, FIRST_VOICE_EVENT, "text_sent_to_voice_ms", "cold/user")
    assert (cold.count, cold.p50_ms, cold.p95_ms) == (1, 3000.0, 3000.0)
    warm = _row(report, FIRST_VOICE_EVENT, "text_sent_to_voice_ms", "warm/user")
    assert (warm.count, warm.p50_ms, warm.p95_ms, warm.min_ms) == (20, 1900.0, 2800.0, 1000.0)
    assert _row(report, FIRST_VOICE_EVENT, "text_sent_to_voice_ms", "warm/user/overlapped").count == 1
    assert _row(report, FIRST_VOICE_EVENT, "text_sent_to_voice_ms", "unbound/user").count == 1
    assert _row(report, FIRST_VOICE_EVENT, "submit_to_voice_ms", "warm/plugin_prompt").count == 1
    assert not [row for row in report.rows if row.group == "warm/plugin_prompt" and row.field.startswith("text_")]
    lines = format_report(report).splitlines()
    [cold_line] = [line for line in lines if "text_sent_to_voice_ms" in line and " cold/user " in line]
    [warm_line] = [line for line in lines if "text_sent_to_voice_ms" in line and " warm/user " in line]
    assert " 1* " in cold_line and " 20 " in warm_line and "*" not in warm_line
    assert any("fewer than 20 samples" in line for line in lines)


def test_records_of_earlier_builds_are_left_out_and_counted() -> None:
    legacy = {"event": FIRST_VOICE_EVENT, "cold_start": False, "input_to_voice_ms": 900}
    report = summarize_latency([legacy, {"event": "chat.latency.interrupt_ack", "ack_ms": 3}, _voice(1000)])

    assert report.legacy_records == 2
    assert [row.count for row in report.rows if row.field == "text_sent_to_voice_ms"] == [1]
    assert "left out: 2 unattributed records" in format_report(report)


def test_turn_outcomes_are_counted_and_failed_or_cancelled_turns_are_their_own_samples() -> None:
    records = [_turn("completed", cold=True), _turn("completed"), _turn("completed", first_line=1500.0)]
    records += [_turn("interrupted", first_line=100.0), _turn("failed"), _turn("silent"), _turn("completed", overlapped=True)]

    report = summarize_latency(records)

    assert report.turns == {
        "cold": {"completed": 1},
        "warm": {"completed": 2, "failed": 1, "interrupted": 1, "silent": 1},
        "warm/overlapped": {"completed": 1},
    }
    completed = _row(report, TURN_EVENT, "submit_to_first_line_ms", "warm/user/completed")
    assert (completed.count, completed.p50_ms, completed.p95_ms) == (2, 900.0, 1500.0)
    assert _row(report, TURN_EVENT, "submit_to_first_line_ms", "warm/user/cancelled").p50_ms == 100.0
    assert _row(report, TURN_EVENT, "submit_to_first_token_ms", "warm/user/failed").count == 1
    assert _row(report, TURN_EVENT, "submit_to_first_line_ms", "warm/user/other").count == 1
    assert _row(report, TURN_EVENT, "submit_to_first_line_ms", "warm/user/overlapped/completed").count == 1
    assert "turns warm: n=5 (completed=2, failed=1, interrupted=1, silent=1); failed 20.0%, cancelled 20.0%" in (
        format_report(report)
    )


def test_stops_without_a_receipt_are_counted_and_receipts_join_their_interrupt() -> None:
    records = [
        {**V, "event": PLAYBACK_STOP_EVENT, "playback_id": "a", "voice_started": True, "cold_start": False},
        {**V, "event": PLAYBACK_STOP_EVENT, "playback_id": "b", "voice_started": True, "cold_start": False},
        {**V, "event": PLAYBACK_STOP_EVENT, "playback_id": "c", "voice_started": False, "cold_start": False},
        {**V, "event": INTERRUPT_EVENT, "playback_id": "a", "stop_dispatch_ms": 4.0, "start_to_stop_ms": 2.0,
         "cold_start": False},
        {**V, "event": STOP_ACK_EVENT, "playback_id": "a", "stop_to_ack_ms": 120.0, "cold_start": False},
    ]

    report = summarize_latency(records)

    stops = report.stops
    assert (stops.stops, stops.voiced_stops, stops.acked, stops.unreceipted, stops.unreceipted_ratio) == (
        3, 2, 1, 2, 0.667,
    )
    assert _row(report, INTERRUPT_EVENT, "interrupt_to_ack_ms", "warm").p50_ms == 122.0
    assert _row(report, STOP_ACK_EVENT, "stop_to_ack_ms", "warm").count == 1
    assert "voice stops: 3 (2 after the voice started); confirmed by a receipt 1, unreceipted 2 (66.7%)" in (
        format_report(report)
    )


def test_per_call_timings_outcomes_and_log_span() -> None:
    records = [
        {**V, "event": STAGE_CUES_CALL_EVENT, "duration_ms": 900, "outcome": "ok", "cold_start": True,
         "timestamp": "2026-12-15T10:00:00+00:00"},
        {**V, "event": STAGE_CUES_CALL_EVENT, "duration_ms": 8000, "outcome": "timeout", "cold_start": None,
         "timestamp": "2026-12-15T10:30:00+00:00"},
        {**V, "event": TTS_SEGMENT_EVENT, "whole_synthesis_ms": 400, "ok": True, "cold_start": False},
        {**V, "event": INTERRUPT_EVENT, "stop_dispatch_ms": 3.5, "duration_ms": 1.0, "cold_start": False},
        {"event": "chat.turn.started", "timestamp": "2026-12-15T11:00:00+00:00"},
        {**V, "event": TTS_SEGMENT_EVENT, "whole_synthesis_ms": True},  # not a number
    ]

    report = summarize_latency(records)

    assert _row(report, STAGE_CUES_CALL_EVENT, "duration_ms", "cold").p50_ms == 900.0
    assert _row(report, STAGE_CUES_CALL_EVENT, "duration_ms", "unbound").p50_ms == 8000.0
    assert _row(report, TTS_SEGMENT_EVENT, "whole_synthesis_ms", "warm").count == 1
    assert _row(report, INTERRUPT_EVENT, "stop_dispatch_ms", "warm").p50_ms == 3.5
    assert not [row for row in report.rows if row.event == INTERRUPT_EVENT and row.field == "duration_ms"]
    assert report.outcomes == {"ok": 1, "timeout": 1}
    assert report.span_seconds == 3600.0
    text = format_report(report)
    assert "log span: 1.000 h" in text and "stage_cues outcomes: ok=1, timeout=1" in text


def test_parse_records_skips_text_and_torn_lines() -> None:
    lines = ['{"event": "a"}\n', "plain console text\n", '{"event": \n', "[1, 2]\n", '  {"event": "b"}  ']

    assert [record["event"] for record in parse_records(lines)] == ["a", "b"]


def test_command_line_reads_globbed_log_files(tmp_path: Path, capsys) -> None:
    lines = [json.dumps(_voice(1000 + n)) for n in range(3)]
    (tmp_path / "20261215-1.jsonl").write_text("\n".join(lines) + "\nnot json\n", encoding="utf-8")
    (tmp_path / "20261215-2.jsonl").write_text(json.dumps(_voice(5000, cold=True)) + "\n", encoding="utf-8")

    assert main([str(tmp_path / "20261215-*.jsonl"), "--json"]) == 0

    payload = json.loads(capsys.readouterr().out)
    groups = {(row["field"], row["group"]): row["count"] for row in payload["rows"]}
    assert groups[("text_sent_to_voice_ms", "warm/user")] == 3
    assert groups[("text_sent_to_voice_ms", "cold/user")] == 1
    assert (payload["min_samples"], payload["stops"]["stops"], payload["legacy_records"]) == (20, 0, 0)


def test_command_line_rejects_patterns_that_match_nothing(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        main([str(tmp_path / "*.jsonl")])
