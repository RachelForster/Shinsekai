"""P02: a voice's start, stop and stop receipt are paired by its own playback attempt.

The real voice playback controller plays through a stage that answers only when the test says so;
the real chat turn service interrupts; receipts come in through the presentation worker as they do
from the bridge. The process probe runs on a fake clock.
"""

from __future__ import annotations

import logging
from queue import Queue
import threading
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import pytest

from application.chat.runtime.turn_wiring import create_chat_turn_service
from application.runtime import turn_latency
from application.runtime.audio_playback_controller import VoicePlaybackController
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INTERRUPT_EVENT,
    PLAYBACK_STOP_EVENT,
    STOP_ACK_EVENT,
    STOP_ACK_WINDOW_SECONDS,
    latency_probe,
)
from application.runtime.turn_latency_playback import watch_playback_latency
from application.runtime.workers import PresentationWorker
from core.messaging.queue import ClearableQueue
from sdk.messages import PresentationMessage

pytestmark = pytest.mark.unit

STAGE = "stage-1"


class Clock:
    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class Stage:
    """A frontend-like backend: it records requests and stops; receipts come from the test."""

    def __init__(self) -> None:
        self.requests: list[str] = []
        self.stopped: list[str] = []
        self.requested = threading.Condition()

    def start(self, request, _signal) -> None:
        with self.requested:
            self.requests.append(request.playback_id)
            self.requested.notify_all()

    def stop(self, request) -> None:
        self.stopped.append(request.playback_id)

    def wait_for(self, count: int) -> str:
        with self.requested:
            assert self.requested.wait_for(lambda: len(self.requests) >= count, timeout=2)
            return self.requests[count - 1]


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context

    saved = getattr(context, "_runtime", None)
    context._runtime = None
    yield
    context._runtime = saved


@pytest.fixture
def clock(monkeypatch, caplog) -> Clock:
    fake = Clock()
    monkeypatch.setattr(latency_probe, "_clock", fake)
    latency_probe.reset()
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    yield fake
    latency_probe.reset()


@pytest.fixture
def stage() -> Stage:
    return Stage()


@pytest.fixture
def chat(stage: Stage):
    """The presentation worker with a real controller, and the turn service that interrupts it."""
    controller = VoicePlaybackController(stage, default_timeout_seconds=5)
    runtime = AppRuntime(
        config=MagicMock(), ui_update_manager=MagicMock(chat_history=[]), llm_manager=MagicMock(),
        tts_manager=None, t2i_manager=None, bgm_list=[], user_input_queue=Queue(), dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(), text_processor=MagicMock(), opencc=SimpleNamespace(convert=str),
    )
    api_config = SimpleNamespace(
        interrupt_enabled=True, is_batch_input_enabled=False, batch_input_timeout=5.0, batch_input_separator="\n"
    )
    runtime.chat_turn_service = create_chat_turn_service(
        config=SimpleNamespace(config=SimpleNamespace(api_config=api_config)),
        user_input_queue=runtime.user_input_queue, dialog_queue=runtime.dialog_queue,
        presentation_queue=runtime.presentation_queue, llm_manager=MagicMock(),
        ui_worker=SimpleNamespace(skip_speech=controller.interrupt), ui_updates=MagicMock(),
    )
    runtime.ui_playback.playback_controller = controller
    set_app_runtime(runtime)
    worker = PresentationWorker(runtime.presentation_queue)
    worker.playback_controller = controller
    worker.ui_out_dispatcher = SimpleNamespace(
        dispatch=lambda out: controller.play_and_wait(character_name=out.name, audio_path=out.audio_path)
    )
    watch_playback_latency(controller, forward_to=runtime.playback)  # as PresentationWorker._init_app does
    return SimpleNamespace(worker=worker, controller=controller, service=runtime.chat_turn_service)


def _events(caplog: pytest.LogCaptureFixture, event: str) -> list[logging.LogRecord]:
    return [record for record in caplog.records if getattr(record, "event", "") == event]


def _present(chat, turn_id: int, dialog_id: str) -> threading.Thread:
    """Present one voiced line of ``turn_id`` on the presentation thread (it blocks while it plays)."""
    out = PresentationMessage(
        character_name="Alice", speech="...", audio_path=f"{dialog_id}.wav", turn_id=turn_id,
        dialog_id=dialog_id, segment_index=0,
    )
    chat.controller.prepare_next()
    thread = threading.Thread(target=chat.worker._dispatch_settled, args=(out,), daemon=True)
    thread.start()
    return thread


def _receipt(chat, playback_id: str, state: str, renderer: str = STAGE) -> bool:
    return chat.worker.handle_playback_signal(playback_id, state, "", renderer_id=renderer)


def _begin(chat, clock: Clock):
    turn = chat.service.begin_turn()
    latency_probe.begin_turn(turn.id, source="user")
    latency_probe.mark_submitted(turn.id)
    return turn


def test_consecutive_interrupts_pair_each_stop_receipt_with_its_own_voice(chat, stage, clock, caplog) -> None:
    first = _begin(chat, clock)
    voice_a = _present(chat, first.id, "d-1")
    a = stage.wait_for(1)
    assert _receipt(chat, a, "started")
    clock.advance(1.0)
    chat.service.submit("stop that")  # interrupt 1 stops voice A at 101.0
    voice_a.join(2)

    second = _begin(chat, clock)
    voice_b = _present(chat, second.id, "d-2")
    b = stage.wait_for(2)
    assert _receipt(chat, b, "started")
    clock.advance(0.5)
    chat.service.submit("and that")  # interrupt 2 stops voice B at 101.5
    voice_b.join(2)
    clock.advance(0.8)
    assert _receipt(chat, a, "interrupted")  # A's receipt arrives late, after the second interrupt
    clock.advance(0.2)
    assert _receipt(chat, b, "interrupted")

    acks = [(r.playback_id, r.turn_id, r.dialog_id, r.stop_to_ack_ms) for r in _events(caplog, STOP_ACK_EVENT)]
    # before the fix: one ack of 800 ms (A's receipt paired with the last interrupt) and none for B
    assert acks == [(a, first.id, "d-1", 1300.0), (b, second.id, "d-2", 1000.0)]
    interrupts = [(r.turn_id, r.playback_id, r.phase) for r in _events(caplog, INTERRUPT_EVENT)]
    assert interrupts == [(first.id, a, "speaking"), (second.id, b, "speaking")]
    assert stage.stopped == [a, b]


def test_a_receipt_the_controller_rejects_confirms_nothing_and_a_late_one_only_its_own_stop(
    chat, stage, clock, caplog
) -> None:
    turn = _begin(chat, clock)
    voice = _present(chat, turn.id, "d-1")
    a = stage.wait_for(1)
    assert _receipt(chat, a, "started")
    chat.service.submit("stop")
    voice.join(2)
    clock.advance(0.3)

    assert _receipt(chat, "unknown-attempt", "interrupted") is False
    assert _receipt(chat, a, "interrupted", renderer="another-stage") is False
    assert _events(caplog, STOP_ACK_EVENT) == []  # before the fix: an ack before the receipt was validated

    clock.advance(0.1)
    assert _receipt(chat, a, "interrupted")
    assert _receipt(chat, a, "interrupted")  # repeated
    [ack] = _events(caplog, STOP_ACK_EVENT)
    assert (ack.playback_id, ack.turn_id, ack.state, ack.stop_to_ack_ms) == (a, turn.id, "interrupted", 400.0)


def test_interleaved_turns_each_time_their_own_first_voice(chat, stage, clock, caplog) -> None:
    first = _begin(chat, clock)
    clock.advance(1.0)
    latency_probe.begin_turn(first.id + 1, source="user", overlapped=True)  # the next turn is generated meanwhile
    latency_probe.mark_submitted(first.id + 1)
    clock.advance(0.5)

    voice = _present(chat, first.id, "d-1")  # the earlier turn's line still plays first
    a = stage.wait_for(1)
    clock.advance(0.1)
    assert _receipt(chat, a, "started")
    assert _receipt(chat, a, "finished")
    voice.join(2)
    voice = _present(chat, first.id + 1, "d-2")
    b = stage.wait_for(2)
    clock.advance(0.2)
    assert _receipt(chat, b, "started")
    assert _receipt(chat, b, "finished")
    voice.join(2)

    records = [
        (r.turn_id, r.dialog_id, r.playback_id, r.submit_to_voice_ms, r.overlapped, r.cold_start)
        for r in _events(caplog, FIRST_VOICE_EVENT)
    ]
    # before the fix: one record, A's start counted as the newer turn's first voice (600 ms)
    assert records == [
        (first.id, "d-1", a, 1600.0, False, True),
        (first.id + 1, "d-2", b, 800.0, True, False),
    ]
    assert _events(caplog, PLAYBACK_STOP_EVENT) == []


def test_a_stop_no_receipt_confirms_stays_unreceipted(chat, stage, clock, caplog) -> None:
    turn = _begin(chat, clock)
    voice = _present(chat, turn.id, "d-1")
    a = stage.wait_for(1)
    assert _receipt(chat, a, "started")
    clock.advance(0.7)
    chat.service.submit("stop")
    voice.join(2)
    clock.advance(STOP_ACK_WINDOW_SECONDS + 1)
    assert _receipt(chat, a, "interrupted")  # accepted by the controller, too late to time the stop

    [stop] = _events(caplog, PLAYBACK_STOP_EVENT)  # before the fix: nothing recorded the stop at all
    assert (stop.playback_id, stop.turn_id, stop.dialog_id, stop.voice_started) == (a, turn.id, "d-1", True)
    [interrupt] = _events(caplog, INTERRUPT_EVENT)
    assert (interrupt.playback_id, interrupt.start_to_stop_ms is not None) == (a, True)
    assert _events(caplog, STOP_ACK_EVENT) == []


def test_the_latency_observer_passes_every_playback_call_on_to_the_settlement(stage, clock) -> None:
    controller = VoicePlaybackController(stage, default_timeout_seconds=5)
    settlement = Mock(spec=["playback_began", "playback_ended"])
    watch_playback_latency(controller, forward_to=settlement)
    result: list = []
    thread = threading.Thread(
        target=lambda: result.append(controller.play_and_wait(character_name="Alice", audio_path="a.wav")), daemon=True
    )
    thread.start()
    a = stage.wait_for(1)

    assert controller.handle_signal(a, "started", "") is True
    assert controller.handle_signal(a, "finished", "") is True
    thread.join(2)

    settlement.playback_began.assert_called_once_with(a)
    [(args, _kwargs)] = settlement.playback_ended.call_args_list
    assert (args[0], str(args[1].value)) == (a, "finished")
    assert str(result[0].state.value) == "finished"
