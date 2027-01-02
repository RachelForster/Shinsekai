"""Every duration says what it is measured from, and each turn is recorded once with its outcome."""

from __future__ import annotations

import json
import logging
from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime.latency import probe as probe_module
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.latency.probe import (
    FIRST_VOICE_EVENT,
    INPUT_KIND_TEXT,
    INPUT_KIND_VOICE,
    STAGE_CUES_CALL_EVENT,
    TTS_SEGMENT_EVENT,
    TURN_EVENT,
    TurnLatencyProbe,
)
from application.runtime.latency.scope import TimingIdentity, timing_scope, timing_scope_of
from application.runtime.latency.stats import LATENCY_EVENTS, MEASURED_FIELDS, summarize_latency
from application.runtime.latency.turns import INPUT_BASIS
from application.runtime.workers import LLMWorker
from core.messaging.chat_turn_service import ChatTurnService
from core.messaging.turn_lifecycle import TurnOutcome
from sdk.logging.configure import _ContextFilter
from sdk.logging.context import LOG_CONTEXT_FIELDS, log_context
from sdk.logging.formatters import JsonLineFormatter
from sdk.logging.redaction import redact_value
from sdk.messages import UserInputMessage

pytestmark = pytest.mark.unit

LINE = SimpleNamespace(name="Alice")
SCENE = SimpleNamespace(name="scene")  # a stage direction, whatever its case


class Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def probe(clock: Clock, caplog: pytest.LogCaptureFixture) -> TurnLatencyProbe:
    caplog.set_level(logging.INFO, logger=probe_module.__name__)
    return TurnLatencyProbe(clock=clock)


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context

    saved = getattr(context, "_runtime", None)
    context._runtime = None
    yield
    context._runtime = saved


def _turn(turn_id: int) -> SimpleNamespace:
    return SimpleNamespace(id=turn_id)


def _events(caplog: pytest.LogCaptureFixture, event: str) -> list[logging.LogRecord]:
    return [record for record in caplog.records if getattr(record, "event", "") == event]


def test_the_first_item_the_first_line_and_the_first_chunk_are_separate_marks(probe, clock, caplog) -> None:
    probe.mark_user_input(INPUT_KIND_VOICE)
    clock.advance(0.1)
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1, streamed=True)
    clock.advance(0.4)
    probe.mark_first_token(1)
    clock.advance(0.3)
    probe.mark_dialog_item(1, SCENE)  # a scene change comes first
    clock.advance(0.5)
    probe.mark_dialog_item(1, LINE)
    probe.mark_first_token(1)  # later chunks change nothing
    clock.advance(0.2)
    probe.turn_ended(_turn(1), TurnOutcome.COMPLETED)
    probe.turn_ended(_turn(1), TurnOutcome.INTERRUPTED)  # a turn ends once

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.submit_to_first_chunk_ms, turn.submit_to_first_item_ms, turn.submit_to_first_line_ms) == (
        400.0, 700.0, 1200.0,
    )
    assert (turn.first_item_is_line, turn.streamed, turn.outcome, turn.voiced) == (False, True, "completed", False)
    assert (turn.input_basis, turn.asr_final_to_first_line_ms, turn.turn_ms) == ("asr_final", 1300.0, 1400.0)
    assert (turn.chat_turn_id, turn.turn_seq, turn.cold_start) == (1, 1, True)
    assert not hasattr(turn, "submit_to_answer_ms")


def test_a_request_that_does_not_stream_is_timed_to_its_whole_response(probe, clock, caplog) -> None:
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1, streamed=False)
    clock.advance(2.0)
    probe.mark_first_token(1)
    probe.mark_dialog_item(1, LINE)
    probe.turn_ended(_turn(1), TurnOutcome.INTERRUPTED)
    probe.turn_ended(_turn(7), TurnOutcome.FAILED)  # a turn the probe never began

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.submit_to_answer_ms, turn.first_item_is_line, turn.outcome) == (2000.0, True, "interrupted")
    assert not hasattr(turn, "submit_to_first_chunk_ms")
    assert (turn.input_basis, turn.pending_inputs) == ("", 0)


def test_an_input_is_attributed_only_when_it_is_the_only_one_waiting(probe, clock, caplog) -> None:
    probe.mark_user_input()
    probe.mark_user_input()  # batched or queued: which one this turn answers is not known
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1)
    probe.mark_user_input()
    clock.advance(1.0)
    probe.turn_ended(_turn(1), TurnOutcome.SUPERSEDED)
    probe.begin_turn(2, source="user")
    probe.mark_submitted(2)
    probe.turn_ended(_turn(2), TurnOutcome.COMPLETED)

    first, second = _events(caplog, TURN_EVENT)
    assert (first.pending_inputs, first.input_basis, first.input_kind) == (2, "", "")
    assert (second.pending_inputs, second.input_basis, second.input_kind) == (1, "input_sent", "text")


def test_a_turn_still_open_when_the_next_begins_is_superseded(probe, clock, caplog) -> None:
    service = ChatTurnService()
    service.add_turn_listener(on_end=probe.turn_ended)
    first = service.begin_turn()
    probe.begin_turn(first.id, source="user")
    clock.advance(1.0)
    second = service.begin_turn()
    probe.begin_turn(second.id, source="user", overlapped=True)
    service.mark_generation_complete(second)
    service.mark_idle(second)
    third = service.begin_turn()  # turn 2 ended before: nothing to supersede
    probe.begin_turn(third.id, source="user")

    assert [(r.chat_turn_id, r.outcome, r.turn_ms) for r in _events(caplog, TURN_EVENT)] == [
        (first.id, "superseded", 1000.0), (second.id, "completed", 0.0),
    ]


def test_the_first_line_shown_is_timed_for_its_own_turn_with_or_without_a_voice(probe, clock, caplog) -> None:
    probe.mark_user_input()
    clock.advance(0.1)
    probe.begin_turn(1, source="user")
    with timing_scope(TimingIdentity(turn_id=1)):
        probe.mark_first_present()  # nothing was asked of the model yet
    probe.mark_submitted(1)
    clock.advance(0.5)
    probe.mark_dialog_item(1, LINE)
    probe.mark_first_present()  # shown for no known turn
    with timing_scope(TimingIdentity(turn_id=9)):
        probe.mark_first_present()
    for _line in range(2):  # only the first line counts
        clock.advance(0.2)
        with timing_scope(TimingIdentity(turn_id=1)):
            probe.mark_first_present()
    probe.turn_ended(_turn(1), TurnOutcome.COMPLETED)

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.submit_to_first_line_ms, turn.submit_to_first_present_ms) == (500.0, 700.0)
    assert (turn.input_sent_to_first_present_ms, turn.voiced) == (800.0, False)


def _run_llm_worker(monkeypatch, probe, chat) -> AppRuntime:
    """Run one typed user turn through the real LLM worker; ``chat`` is the model's answer."""
    monkeypatch.setattr("application.runtime.workers.llm_worker.latency_probe", probe)
    user_input_queue: Queue = Queue()
    dialog_queue: Queue = Queue()
    runtime = AppRuntime(
        config=MagicMock(), ui_update_manager=MagicMock(chat_history=[]), llm_manager=MagicMock(),
        tts_manager=None, t2i_manager=None, bgm_list=[], user_input_queue=user_input_queue,
        dialog_queue=dialog_queue, presentation_queue=Queue(), text_processor=MagicMock(),
        opencc=SimpleNamespace(convert=lambda value: value),
    )
    runtime.chat_turn_service.add_turn_listener(on_end=probe.turn_ended)
    set_app_runtime(runtime)
    runtime.config.config.api_config.is_streaming = True
    runtime.llm_manager.chat.side_effect = chat
    user_input_queue.put(UserInputMessage(text="hello"))
    user_input_queue.put(None)

    LLMWorker(user_input_queue, dialog_queue).run()
    return runtime


def _finish_presenting(runtime: AppRuntime) -> None:
    """What the presentation worker does once nothing of the turn is left to show."""
    service = runtime.chat_turn_service
    assert service.mark_idle(service.current_turn())


def test_llm_worker_marks_its_first_chunk_first_item_and_first_line(monkeypatch, probe, clock, caplog) -> None:
    def chat(*_args, **_kwargs):
        clock.advance(0.4)
        yield '{"dialog":['
        clock.advance(0.3)
        yield '{"character_name":"SCENE","speech":"park"},'
        clock.advance(0.5)
        yield '{"character_name":"Alice","speech":"Hi","sprite":"0"}]}'

    runtime = _run_llm_worker(monkeypatch, probe, chat)
    scene, line = runtime.dialog_queue.get_nowait(), runtime.dialog_queue.get_nowait()
    with timing_scope_of(line):
        probe.playback_requested("p1")
    probe.playback_receipt("p1", "started", True)
    _finish_presenting(runtime)

    [turn] = _events(caplog, TURN_EVENT)
    assert (scene.name, turn.streamed, turn.first_item_is_line) == ("SCENE", True, False)
    assert (turn.submit_to_first_chunk_ms, turn.submit_to_first_item_ms, turn.submit_to_first_line_ms) == (
        400.0, 700.0, 1200.0,
    )
    [voice] = _events(caplog, FIRST_VOICE_EVENT)
    assert voice.chat_turn_id == line.turn_id
    assert (voice.submit_to_first_line_ms, voice.first_line_to_voice_ms) == (1200.0, 0.0)


@pytest.mark.parametrize("answer", ["", ConnectionError("no model")])
def test_a_request_that_fails_or_answers_without_dialog_is_a_failed_turn(monkeypatch, probe, caplog, answer) -> None:
    def chat(*_args, **_kwargs):
        if isinstance(answer, Exception):
            raise answer
        return iter([answer])

    runtime = _run_llm_worker(monkeypatch, probe, chat)
    assert runtime.dialog_queue.empty()
    _finish_presenting(runtime)

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.outcome, turn.voiced, turn.submit_to_first_line_ms) == ("failed", False, None)


def test_the_log_context_of_the_worker_does_not_replace_the_turn_a_record_measures(probe, caplog) -> None:
    """The worker logs inside ``log_context(turn_id=...)``, whose fields the real filter writes on every record."""
    context_filter = _ContextFilter("chat", "test", "session")
    caplog.handler.addFilter(context_filter)
    try:
        with log_context(turn_id="turn_1a2b"):
            probe.begin_turn(99, source="user")
            probe.turn_ended(_turn(99), TurnOutcome.FAILED)
    finally:
        caplog.handler.removeFilter(context_filter)

    [failed] = _events(caplog, TURN_EVENT)
    assert (failed.chat_turn_id, failed.outcome) == (99, "failed")
    assert failed.turn_id == "turn_1a2b"  # joins the turn's other logs
    assert set(probe.tags_for(TimingIdentity())).isdisjoint(LOG_CONTEXT_FIELDS)


@pytest.mark.parametrize("streamed", [True, False])
@pytest.mark.parametrize("kind", [INPUT_KIND_TEXT, INPUT_KIND_VOICE])
def test_the_log_file_keeps_every_figure(monkeypatch, probe, clock, caplog, kind, streamed) -> None:
    """The formatter redacts fields by their name, so a badly named duration never reaches the statistics."""
    monkeypatch.delenv("SHINSEKAI_LOG_CONTENT", raising=False)
    probe.mark_user_input(kind)
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1, streamed=streamed)
    clock.advance(1.0)
    probe.mark_first_token(1)
    probe.mark_dialog_item(1, LINE)
    with timing_scope(TimingIdentity(turn_id=1, dialog_id="d")):
        probe.mark_first_present()
        probe.playback_requested("p")
    probe.playback_receipt("p", "started", True)
    probe.interrupted(1, 0.0)
    probe.playback_stop_requested("p")
    probe.playback_receipt("p", "interrupted", False)
    probe.turn_ended(_turn(1), TurnOutcome.INTERRUPTED)

    logged = [json.loads(JsonLineFormatter().format(record)) for record in caplog.records]
    assert {record["event"] for record in logged} == LATENCY_EVENTS - {STAGE_CUES_CALL_EVENT, TTS_SEGMENT_EVENT}
    assert [(r["event"], key) for r in logged for key, value in r.items() if "redacted" in str(value)] == []
    assert all(redact_value(1.0, key=name) == 1.0 for names in MEASURED_FIELDS.values() for name in names)
    basis = INPUT_BASIS[kind]
    fields = {row.field for row in summarize_latency(logged).rows}
    assert {f"{basis}_to_voice_ms", f"{basis}_to_first_present_ms"} <= fields
    assert ("submit_to_first_chunk_ms" if streamed else "submit_to_answer_ms") in fields
