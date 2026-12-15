"""The chat pipeline feeds the latency probe at the right points and nothing else changes."""

from __future__ import annotations

import logging
from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

import pytest

from application.chat.dialog_media.tts_plan import PlannedTtsSegment, TtsPlan, execute_tts_plan
from application.chat.runtime import stream_wiring
from application.chat.runtime.turn_wiring import create_chat_turn_service
from application.runtime import turn_latency
from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.turn_latency import (
    FIRST_VOICE_EVENT,
    INTERRUPT_EVENT,
    TTS_SEGMENT_EVENT,
    TurnLatencyProbe,
)
from application.runtime.turn_latency_playback import PlaybackLatencyObserver
from application.runtime.turn_latency_scope import timing_scope_of
from application.runtime.workers import LLMWorker, PresentationWorker
from core.messaging.queue import ClearableQueue
from sdk.messages import PresentationMessage, UserInputMessage

pytestmark = pytest.mark.unit


def _events(caplog: pytest.LogCaptureFixture, event: str) -> list[logging.LogRecord]:
    return [record for record in caplog.records if getattr(record, "event", "") == event]


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context

    saved = getattr(context, "_runtime", None)
    context._runtime = None
    yield
    context._runtime = saved


def test_turn_service_interrupt_is_reported_with_its_dispatch_time(caplog) -> None:
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    api_config = SimpleNamespace(
        interrupt_enabled=True, is_batch_input_enabled=False, batch_input_timeout=5.0, batch_input_separator="\n"
    )
    ui_worker = MagicMock()
    service = create_chat_turn_service(
        config=SimpleNamespace(config=SimpleNamespace(api_config=api_config)),
        user_input_queue=Queue(),
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=MagicMock(),
        ui_worker=ui_worker,
        ui_updates=MagicMock(),
    )
    service.begin_turn()

    service.submit("next")

    ui_worker.skip_speech.assert_called_once_with()
    [record] = _events(caplog, INTERRUPT_EVENT)
    assert record.stop_dispatch_ms >= 0.0


def _wiring(emit_user_text) -> stream_wiring._StreamingSessionWiring:
    instance = stream_wiring._StreamingSessionWiring(
        args=SimpleNamespace(history=""),
        config=SimpleNamespace(),
        startup=SimpleNamespace(llm_manager=SimpleNamespace(), tts_manager=None),
        transport=SimpleNamespace(emit=Mock(), bind_command_dispatcher=Mock()),
        runtime=SimpleNamespace(input_queue=object(), presentation_queue=object(), ui_worker=None),
        ui_updates=SimpleNamespace(post_notification=Mock()),
        chat_turn_service=SimpleNamespace(submit=Mock(), options=SimpleNamespace(batch_enabled=False)),
        shutdown_session=Mock(),
        translate=lambda key, **_kwargs: key,
        create_asr_adapter=Mock(),
        save_history=Mock(return_value=True),
    )
    instance.emit_user_text = emit_user_text
    return instance


def test_text_and_voice_input_are_marked_before_the_turn_is_delivered(monkeypatch) -> None:
    calls: list[str] = []
    probe = SimpleNamespace(mark_user_input=lambda kind: calls.append(f"mark:{kind}"))
    monkeypatch.setattr(stream_wiring, "latency_probe", probe)
    instance = _wiring(lambda text, **_kwargs: calls.append(f"emit:{text}"))

    assert instance.submit_runtime_text("typed", notify_key=None)
    assert instance._submit_asr_text("spoken")

    assert calls == ["mark:text", "emit:typed", "mark:voice", "emit:spoken"]


def test_llm_worker_marks_the_turn_its_request_and_first_line(monkeypatch, caplog) -> None:
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    probe = TurnLatencyProbe()
    monkeypatch.setattr("application.runtime.workers.llm_worker.latency_probe", probe)
    user_input_queue: Queue = Queue()
    dialog_queue: Queue = Queue()
    runtime = AppRuntime(
        config=MagicMock(),
        ui_update_manager=MagicMock(chat_history=[]),
        llm_manager=MagicMock(),
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=user_input_queue,
        dialog_queue=dialog_queue,
        presentation_queue=Queue(),
        text_processor=MagicMock(),
        opencc=SimpleNamespace(convert=lambda value: value),
    )
    set_app_runtime(runtime)
    runtime.config.config.api_config.is_streaming = False
    runtime.llm_manager.chat.return_value = '{"character_name":"Alice","speech":"Hi","sprite":"0"}'
    probe.mark_user_input()
    user_input_queue.put(UserInputMessage(text="hello"))
    user_input_queue.put(None)

    LLMWorker(user_input_queue, dialog_queue).run()
    item = dialog_queue.get_nowait()
    with timing_scope_of(item):  # the item's voice is requested while it is presented
        probe.playback_requested("p1")
    probe.playback_receipt("p1", "started", True)

    assert item.text == "Hi"
    [record] = _events(caplog, FIRST_VOICE_EVENT)
    assert (record.turn_id, record.playback_id) == (item.turn_id, "p1")
    assert (record.turn_seq, record.cold_start, record.source, record.overlapped) == (1, True, "user", False)
    assert record.input_kind == "text"
    assert record.submit_to_first_line_ms is not None and record.first_line_to_voice_ms is not None


def test_the_started_callback_of_a_dialog_voice_only_pauses_asr() -> None:
    """The first voice is timed from the controller's accepted receipt, not from this callback."""
    from application.chat.presentation.handlers.presentation import CharacterDialogUiHandler

    ui = MagicMock()
    playback = MagicMock()
    playback.play_and_wait.return_value = SimpleNamespace(error="")
    runtime = SimpleNamespace(
        player_character="",
        read_player_speech=False,
        allow_player_dialogue=True,
        ui_update_manager=ui,
        config=None,
        ui_playback=SimpleNamespace(playback_controller=playback, task_done_requested=None),
    )
    module = "application.chat.presentation.handlers.presentation"
    with (
        patch(f"{module}.get_app_runtime", return_value=runtime),
        patch(f"{module}.get_character_by_name", return_value=None),
        patch(f"{module}.Path.exists", return_value=True),
    ):
        CharacterDialogUiHandler().handle(
            PresentationMessage(name="Alice", text="Hi", audio_path="line.wav", asset_id=None, timeout=0)
        )
        ui.post_pause_asr.assert_not_called()
        playback.play_and_wait.call_args.kwargs["on_started"]()

    ui.post_pause_asr.assert_called_once_with()


@pytest.mark.parametrize("state", ["interrupted", "started", "finished"])
@pytest.mark.parametrize("accepted", [True, False])
def test_the_presentation_worker_passes_receipts_to_the_controller_untimed(caplog, state, accepted) -> None:
    """Receipts are timed by the controller's observer once accepted, never before validation."""
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    worker = PresentationWorker(Queue())
    worker.playback_controller = Mock()
    worker.playback_controller.handle_signal.return_value = accepted

    assert worker.handle_playback_signal("p1", state, "", renderer_id="r") is accepted

    worker.playback_controller.handle_signal.assert_called_once_with("p1", state, "", renderer_id="r")
    assert [record for record in caplog.records if hasattr(record, "event")] == []


def test_the_presentation_worker_times_its_controller_and_still_settles_through_it(monkeypatch) -> None:
    settlement = Mock()
    runtime = SimpleNamespace(
        ui_update_manager=SimpleNamespace(audio_playback_owner="frontend"),
        ui_playback=SimpleNamespace(),
        playback=settlement,
        chat_turn_service=Mock(spec=["add_turn_listener"]),
        llm_manager=object(),
    )
    monkeypatch.setattr("application.runtime.workers.presentation_worker.get_app_runtime", lambda: runtime)
    worker = PresentationWorker(Queue())
    worker.ui_out_dispatcher = Mock()

    worker._init_app()

    observer = worker.playback_controller.observer
    assert isinstance(observer, PlaybackLatencyObserver)
    assert (observer.probe, observer.forward_to) == (turn_latency.latency_probe, settlement)
    settlement.bind.assert_called_once_with(runtime.chat_turn_service, runtime.llm_manager)
    runtime.chat_turn_service.add_turn_listener.assert_called_once()  # each turn's end is recorded


def test_each_synthesized_segment_is_timed_even_when_it_fails(caplog) -> None:
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    paths = iter(["a.wav", ""])
    manager = SimpleNamespace(
        tts_adapter=SimpleNamespace(),
        switch_model=Mock(),
        generate_tts=lambda text, **_kwargs: next(paths),
    )
    segment = PlannedTtsSegment(text="hello", ref_audio_path="", prompt_text="", prompt_lang="")
    plan = TtsPlan(
        character_name="Alice",
        model_switch_payload={},
        segments=(segment, segment),
        speed_factor=1.0,
        voice_instruct="",
    )

    assert list(execute_tts_plan(plan, manager=manager, manage_session=False)) == ["a.wav", ""]

    records = _events(caplog, TTS_SEGMENT_EVENT)
    assert [(record.clip_index, record.clips, record.ok) for record in records] == [(0, 2, True), (1, 2, False)]
    assert all(record.chars == 5 and record.adapter == "SimpleNamespace" for record in records)
    # the adapters return whole files: the figure is the whole synthesis, never a time to first audio
    assert all(record.whole_synthesis_ms >= 0.0 for record in records)
    assert not any(hasattr(record, "duration_ms") or hasattr(record, "segment_index") for record in records)
