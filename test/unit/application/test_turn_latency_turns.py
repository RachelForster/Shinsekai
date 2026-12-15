"""P02: every duration says what it is measured from, and each turn is recorded once with its outcome."""

from __future__ import annotations

import logging
from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime import turn_latency
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INPUT_KIND_VOICE,
    TURN_EVENT,
    TurnLatencyProbe,
)
from application.runtime.turn_latency_playback import watch_playback_latency
from application.runtime.turn_latency_scope import timing_scope_of
from application.runtime.workers import LLMWorker
from core.messaging.chat_turn_service import ChatTurnService
from core.messaging.turn_lifecycle import TurnOutcome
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
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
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
    probe.turn_ended(SimpleNamespace(id=1), TurnOutcome.COMPLETED)
    probe.turn_ended(SimpleNamespace(id=1), TurnOutcome.COMPLETED)  # once per turn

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
    probe.turn_ended(SimpleNamespace(id=1), TurnOutcome.INTERRUPTED)
    probe.turn_ended(SimpleNamespace(id=7), TurnOutcome.FAILED)  # a turn the probe never began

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
    for turn_id in (1, 2):
        probe.turn_ended(turn_id, TurnOutcome.COMPLETED)

    first, second = _events(caplog, TURN_EVENT)
    assert (first.pending_inputs, first.input_basis, first.input_kind) == (2, "", "")
    assert (second.pending_inputs, second.input_basis, second.input_kind) == (1, "text_sent", "text")


def test_turn_ends_reach_the_probe_through_the_playback_watch(probe, clock, caplog) -> None:
    service = ChatTurnService(clock=clock)
    controller = SimpleNamespace(observer=None)
    watch_playback_latency(controller, turn_service=service, probe=probe)
    watch_playback_latency(controller, turn_service=service, probe=probe)  # watched again: heard once
    turn = service.begin_turn()
    probe.begin_turn(turn.id, source="user")

    service.interrupt()

    [record] = _events(caplog, TURN_EVENT)
    assert (record.turn_id, record.outcome) == (turn.id, "interrupted")


def test_llm_worker_marks_its_first_chunk_first_item_and_first_line(monkeypatch, clock, caplog) -> None:
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    probe = TurnLatencyProbe(clock=clock)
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

    def chat(*_args, **_kwargs):
        clock.advance(0.4)
        yield '{"dialog":['
        clock.advance(0.3)
        yield '{"character_name":"SCENE","speech":"park"},'
        clock.advance(0.5)
        yield '{"character_name":"Alice","speech":"Hi","sprite":"0"}]}'

    runtime.llm_manager.chat.side_effect = chat
    user_input_queue.put(UserInputMessage(text="hello"))
    user_input_queue.put(None)

    LLMWorker(user_input_queue, dialog_queue).run()
    scene, line = dialog_queue.get_nowait(), dialog_queue.get_nowait()
    with timing_scope_of(line):
        probe.playback_requested("p1")
    probe.playback_receipt("p1", "started", True)
    probe.turn_ended(line.turn_id, TurnOutcome.COMPLETED)

    [turn] = _events(caplog, TURN_EVENT)
    assert (scene.name, turn.streamed, turn.first_item_is_line) == ("SCENE", True, False)
    assert (turn.submit_to_first_token_ms, turn.submit_to_first_item_ms, turn.submit_to_first_line_ms) == (
        400.0, 700.0, 1200.0,
    )
    [voice] = _events(caplog, FIRST_VOICE_EVENT)
    assert (voice.turn_id, voice.submit_to_first_line_ms, voice.first_line_to_voice_ms) == (line.turn_id, 1200.0, 0.0)
