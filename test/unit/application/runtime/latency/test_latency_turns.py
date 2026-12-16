"""Every duration says what it is measured from, and each turn is recorded once with its outcome."""

from __future__ import annotations

import logging
from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime.latency import probe as probe_module
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.latency.probe import (
    FIRST_VOICE_EVENT,
    INPUT_KIND_VOICE,
    TURN_EVENT,
    TurnLatencyProbe,
)
from application.runtime.latency.scope import timing_scope_of
from application.runtime.latency.turns import TURN_COMPLETED, TURN_FAILED, TURN_INTERRUPTED, TURN_SUPERSEDED
from application.runtime.workers import LLMWorker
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
    probe.turn_ended(1, TURN_COMPLETED)
    probe.turn_ended(1, TURN_INTERRUPTED)  # a turn ends once

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.submit_to_first_token_ms, turn.submit_to_first_item_ms, turn.submit_to_first_line_ms) == (
        400.0, 700.0, 1200.0,
    )
    assert (turn.first_item_is_line, turn.streamed, turn.outcome, turn.voiced) == (False, True, "completed", False)
    assert (turn.input_basis, turn.asr_final_to_first_line_ms, turn.turn_ms) == ("asr_final", 1300.0, 1400.0)
    assert (turn.turn_id, turn.turn_seq, turn.cold_start) == (1, 1, True)
    assert not hasattr(turn, "submit_to_response_ms")


def test_a_request_that_does_not_stream_is_timed_to_its_whole_response(probe, clock, caplog) -> None:
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1, streamed=False)
    clock.advance(2.0)
    probe.mark_first_token(1)
    probe.mark_dialog_item(1, LINE)
    probe.turn_ended(1, TURN_INTERRUPTED)
    probe.turn_ended(7, TURN_FAILED)  # a turn the probe never began
    probe.turn_ended(SimpleNamespace(), TURN_FAILED)  # nor one without an id

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.submit_to_response_ms, turn.first_item_is_line, turn.outcome) == (2000.0, True, "interrupted")
    assert not hasattr(turn, "submit_to_first_token_ms")
    assert (turn.input_basis, turn.pending_inputs) == ("", 0)


def test_an_input_is_attributed_only_when_it_is_the_only_one_waiting(probe, clock, caplog) -> None:
    probe.mark_user_input()
    probe.mark_user_input()  # batched or queued: which one this turn answers is not known
    probe.begin_turn(1, source="user")
    probe.mark_submitted(1)
    probe.mark_user_input()
    clock.advance(1.0)
    probe.begin_turn(2, source="user")
    probe.mark_submitted(2)
    probe.turn_ended(2, TURN_COMPLETED)

    first, second = _events(caplog, TURN_EVENT)
    assert (first.pending_inputs, first.input_basis, first.input_kind) == (2, "", "")
    assert (second.pending_inputs, second.input_basis, second.input_kind) == (1, "text_sent", "text")


def test_a_turn_still_open_when_the_next_begins_is_superseded(probe, clock, caplog) -> None:
    probe.begin_turn(1, source="user")
    clock.advance(1.0)
    probe.begin_turn(2, source="user", overlapped=True)
    probe.turn_ended(1, TURN_COMPLETED)  # already recorded
    probe.turn_ended(2, TURN_COMPLETED)
    probe.begin_turn(3, source="user")  # turn 2 ended before: nothing to supersede

    assert [(r.turn_id, r.outcome, r.turn_ms) for r in _events(caplog, TURN_EVENT)] == [
        (1, TURN_SUPERSEDED, 1000.0), (2, TURN_COMPLETED, 0.0),
    ]


def _run_llm_worker(monkeypatch, probe, chat) -> Queue:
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
    set_app_runtime(runtime)
    runtime.config.config.api_config.is_streaming = True
    runtime.llm_manager.chat.side_effect = chat
    user_input_queue.put(UserInputMessage(text="hello"))
    user_input_queue.put(None)

    LLMWorker(user_input_queue, dialog_queue).run()
    return dialog_queue


def test_llm_worker_marks_its_first_chunk_first_item_and_first_line(monkeypatch, probe, clock, caplog) -> None:
    def chat(*_args, **_kwargs):
        clock.advance(0.4)
        yield '{"dialog":['
        clock.advance(0.3)
        yield '{"character_name":"SCENE","speech":"park"},'
        clock.advance(0.5)
        yield '{"character_name":"Alice","speech":"Hi","sprite":"0"}]}'

    dialog_queue = _run_llm_worker(monkeypatch, probe, chat)
    scene, line = dialog_queue.get_nowait(), dialog_queue.get_nowait()
    with timing_scope_of(line):
        probe.playback_requested("p1")
    probe.playback_receipt("p1", "started", True)
    probe.turn_ended(line.turn_id, TURN_COMPLETED)

    [turn] = _events(caplog, TURN_EVENT)
    assert (scene.name, turn.streamed, turn.first_item_is_line) == ("SCENE", True, False)
    assert (turn.submit_to_first_token_ms, turn.submit_to_first_item_ms, turn.submit_to_first_line_ms) == (
        400.0, 700.0, 1200.0,
    )
    [voice] = _events(caplog, FIRST_VOICE_EVENT)
    assert (voice.turn_id, voice.submit_to_first_line_ms, voice.first_line_to_voice_ms) == (line.turn_id, 1200.0, 0.0)


@pytest.mark.parametrize("answer", ["", ConnectionError("no model")])
def test_a_request_that_fails_or_answers_without_dialog_is_a_failed_turn(monkeypatch, probe, caplog, answer) -> None:
    def chat(*_args, **_kwargs):
        if isinstance(answer, Exception):
            raise answer
        return iter([answer])

    assert _run_llm_worker(monkeypatch, probe, chat).empty()

    [turn] = _events(caplog, TURN_EVENT)
    assert (turn.outcome, turn.voiced, turn.submit_to_first_line_ms) == (TURN_FAILED, False, None)
