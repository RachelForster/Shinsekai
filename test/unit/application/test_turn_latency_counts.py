"""The statistics count director calls, timeouts and rejections, line-order holds and misorders."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from queue import Queue

import pytest

from application.chat.dialog_media.direct_line import showable_sprite
from application.chat.dialog_media.director_requests import BUSY, DirectorRequests
from application.chat.dialog_media.stage_director import SKIP_NOVEL_SCRIPT, log_stage_cues_skipped
from application.runtime.latency import probe as turn_latency
from application.runtime.line_order import ORDER_HELD_EVENT, ORDER_MISORDERED_EVENT, LineOrder, PresentedOrder
from application.runtime.latency.probe import LATENCY_SCHEMA, STAGE_CUES_CALL_EVENT
from application.runtime.latency.counts import format_counts, summarize_counts
from application.runtime.latency.scope import TimingIdentity, timing_scope
from application.runtime.latency.stats import format_report, main, parse_records, summarize_latency
from sdk.logging.formatters import JsonLineFormatter
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.chat.test_stage_cues import _FakeLlm, _line, _pass, _runtime

pytestmark = pytest.mark.unit
V = {"schema": LATENCY_SCHEMA}


def _records() -> list[dict]:
    calls = ["ok", "ok", "ok", "timeout", "error", "cancelled"]
    return [
        *({**V, "event": STAGE_CUES_CALL_EVENT, "outcome": outcome, "duration_ms": 100.0} for outcome in calls),
        {**V, "event": "stage_cues.busy"},
        {**V, "event": "stage_cues.bad_json"},
        {**V, "event": "stage_cues.text_rejected"},
        {**V, "event": "stage_cues.sprite_rejected", "reason": "not_offered"},
        {**V, "event": "stage_cues.sprite_rejected", "reason": "unusable"},
        {**V, "event": "stage_cues.skipped", "reason": "novel_script"},
        {**V, "event": "stage_cues.skipped", "reason": "novel_script"},
        {**V, "event": "stage_cues.skipped", "reason": "player_line"},
        {**V, "event": "stage_cues.circuit_open"},
        {**V, "event": ORDER_HELD_EVENT, "outputs": 2, "held_ms": 120.0},
        {**V, "event": ORDER_HELD_EVENT, "outputs": 1, "held_ms": 80.5},
        {**V, "event": ORDER_MISORDERED_EVENT},
        {"event": "stage_cues.bad_json"},  # an earlier build: not attributed, left out
        {"event": ORDER_MISORDERED_EVENT, "schema": LATENCY_SCHEMA - 1},
    ]


def test_director_and_line_order_records_are_counted_apart() -> None:
    counts = summarize_counts(_records())

    assert counts.director_calls == 6
    assert counts.director_outcomes == {"cancelled": 1, "error": 1, "ok": 3, "timeout": 1}
    assert (counts.director_timeouts, counts.director_not_sent, counts.circuit_opened) == (1, 1, 1)
    assert counts.director_rejected == {"bad_json": 1, "sprite_not_offered": 1, "sprite_unusable": 1, "text": 1}
    assert counts.director_skipped == {"novel_script": 2, "player_line": 1}
    assert (counts.held_items, counts.held_outputs, counts.held_ms_max) == (2, 3, 120.0)
    assert counts.misordered == 1


def test_the_report_prints_the_counts_and_the_json_carries_them(tmp_path: Path, capsys) -> None:
    text = format_report(summarize_latency(_records()))
    assert "director: calls 6 (cancelled=1, error=1, ok=3, timeout=1); timeouts 1; not sent (cap full) 1" in text
    assert "rejected 4 (bad_json=1, sprite_not_offered=1, sprite_unusable=1, text=1)" in text
    assert "line order: held 2 items (3 outputs, longest wait 120.0 ms); misordered 1" in text

    (tmp_path / "20261215-1.jsonl").write_text("\n".join(json.dumps(r) for r in _records()) + "\n", encoding="utf-8")
    assert main([str(tmp_path / "*.jsonl"), "--json"]) == 0
    counts = json.loads(capsys.readouterr().out)["media_counts"]
    assert (counts["director_calls"], counts["director_timeouts"], counts["misordered"], counts["held_items"]) == (
        6, 1, 1, 2,
    )


def test_no_records_count_nothing() -> None:
    counts = summarize_counts([])

    assert format_counts(counts) == [
        "director: calls 0; timeouts 0; not sent (cap full) 0; rejected 0; skipped 0; breaker opened 0",
        "line order: held 0 items (0 outputs, longest wait n/a); misordered 0",
    ]


@pytest.fixture
def probe(caplog):
    turn_latency.latency_probe.reset()
    turn_latency.latency_probe.begin_turn(7, source="user")
    caplog.set_level(logging.INFO)
    yield
    turn_latency.latency_probe.reset()


def _logged(caplog) -> list[dict]:
    """The records as the chat process writes them to its JSONL log, read back."""
    formatter = JsonLineFormatter()
    return list(parse_records(formatter.format(record) for record in caplog.records))


def test_the_records_the_media_stage_logs_are_counted_as_they_happened(probe, caplog, monkeypatch) -> None:
    monkeypatch.setattr(
        "application.chat.dialog_media.director_requests.resolve_feature_llm_factory_kwargs", lambda *_: {}
    )
    item = TimingIdentity(7, "d-2")
    with timing_scope(item):
        stage_cues, _built = _pass(_FakeLlm("not json at all"))
        stage_cues.apply(_runtime(), _line(), character_name="琉璃")  # one call, its answer rejected
        log_stage_cues_skipped(SKIP_NOVEL_SCRIPT)
        written = LLMDialogMessage(name="Alice", text="x", asset_id="1")
        showable_sprite(written.model_copy(update={"asset_id": "5"}), written, object(), lambda _id: None)
        full = DirectorRequests(
            name="stage_cues", feature="stage_cues", call_event=STAGE_CUES_CALL_EVENT,
            adapter_factory=lambda _c: _FakeLlm("{}"), timeout=1.0, max_in_flight=1,
        )
        full._in_flight.acquire()  # the route's only slot is taken
        assert full.ask(None, lambda: ("s", "u")).outcome == BUSY

    order = LineOrder(watch=PresentedOrder())
    queue: Queue = Queue()
    first = order.open(LLMDialogMessage(name="A", text="1", turn_id=7, dialog_id="d-1"), queue)
    second = order.open(LLMDialogMessage(name="A", text="2", turn_id=7, dialog_id="d-2"), queue)
    second.put(PresentationMessage(name="A", text="2", audio_path="", turn_id=7, dialog_id="d-2"))
    order.close(first)
    order.close(second)

    watch = PresentedOrder()
    watch.note(7, "d-1", 1)
    watch.note(7, "d-2", 2)
    for dialog_id in ("d-2", "d-1"):  # line 1 shown after line 2: out of order
        watch.presented(PresentationMessage(name="A", text="", audio_path="", turn_id=7, dialog_id=dialog_id))

    records = _logged(caplog)
    counts = summarize_counts(records)
    assert (counts.director_calls, counts.director_outcomes) == (1, {"ok": 1})
    assert counts.director_rejected == {"bad_json": 1, "sprite_unusable": 1}
    assert (counts.director_skipped, counts.director_not_sent) == ({"novel_script": 1}, 1)
    assert (counts.held_items, counts.held_outputs, counts.misordered) == (1, 1, 1)
    counted = [r for r in records if r.get("event") in {"stage_cues.bad_json", ORDER_HELD_EVENT, ORDER_MISORDERED_EVENT}]
    assert {(r["chat_turn_id"], r["turn_seq"]) for r in counted} == {(7, 1)}
    # Identifiers and durations only: no line text in what is counted.
    assert all("not json" not in json.dumps(r, ensure_ascii=False) for r in counted)
