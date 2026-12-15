"""Continuous recognition resumes after every turn that paused it, however that turn ends (T01)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.asr.streaming_controller import StreamingASRController
from application.chat.capabilities.perception import (
    PerceptionSessionCapability,
    PerceptionTurnContextProvider,
)
from application.chat.capabilities.pipeline import TurnContextPipeline
from application.chat.runtime import stream_wiring
from application.chat.runtime.turn_input_pause import AsrTurnPause
from core.chat_history.models import PERCEPTION_SOURCE
from test.unit.adapters.test_streaming_asr_controller import _FakeASRAdapter, _wait_until
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    LINE,
    Clock,
    _isolate_app_runtime,
    _line,
    _presentation_worker,
    _run_llm_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


@pytest.fixture
def listening_asr():
    """A real controller with continuous recognition already switched on."""
    adapters: list[_FakeASRAdapter] = []
    events: list[dict] = []

    def factory(callback):
        adapters.append(_FakeASRAdapter(callback))
        return adapters[-1]

    controller = StreamingASRController(
        adapter_factory=factory, emit_event=events.append, submit_final=lambda _text: True, resume_delay_seconds=0.01
    )
    controller.user_resume()
    _wait_until(lambda: bool(adapters) and adapters[0].calls == ["start"])
    resumes: list[int] = []
    reply_finished = controller.reply_finished

    def counted_reply_finished() -> None:
        resumes.append(1)
        reply_finished()

    controller.reply_finished = counted_reply_finished
    yield SimpleNamespace(controller=controller, adapter=adapters[0], events=events, resumes=resumes)
    controller.close()


def _running(asr) -> bool:
    states = [event for event in asr.events if event.get("type") == "asr.state"]
    return bool(states) and states[-1]["running"] is True


def _wire_session(runtime, asr, monkeypatch):
    """The production wiring: streaming session hooks plus the perception capability binding."""
    wiring = stream_wiring._StreamingSessionWiring(
        args=SimpleNamespace(history=""),
        config=SimpleNamespace(),
        startup=SimpleNamespace(llm_manager=SimpleNamespace(), tts_manager=None),
        transport=SimpleNamespace(emit=MagicMock(), bind_command_dispatcher=MagicMock()),
        runtime=SimpleNamespace(input_queue=None, presentation_queue=runtime.presentation_queue, ui_worker=None),
        ui_updates=runtime.ui_update_manager,
        chat_turn_service=runtime.chat_turn_service,
        shutdown_session=MagicMock(),
        translate=lambda key, **_kwargs: key,
        create_asr_adapter=MagicMock(),
        save_history=MagicMock(),
    )
    monkeypatch.setattr(wiring, "_create_streaming_asr", lambda: asr.controller)
    monkeypatch.setattr(wiring, "_create_command_dispatcher", lambda: SimpleNamespace())
    bindings = wiring.wire()
    provider = PerceptionTurnContextProvider(hooks=MagicMock(), coordinator=MagicMock())
    capability = PerceptionSessionCapability()
    capability._provider = provider
    capability.bind_streaming_session(SimpleNamespace(bindings=bindings, app_runtime=runtime))
    runtime.turn_context_pipeline = TurnContextPipeline([provider])
    return bindings


def test_a_screen_comment_that_expires_before_it_is_shown_resumes_listening(listening_asr, monkeypatch):
    """Scheduled at 0 s, admitted by the input worker at 19 s, first line ready at 23 s."""
    clock = Clock(0.0)
    runtime = _runtime(clock)
    runtime.llm_manager.chat.return_value = LINE
    _wire_session(runtime, listening_asr, monkeypatch)
    service = runtime.chat_turn_service
    service.schedule_turn("look", source=PERCEPTION_SOURCE)

    clock.now = 19.0
    _run_llm_worker(runtime, runtime.user_input_queue.get_nowait())
    assert not _running(listening_asr)  # admission paused recognition for the comment
    clock.now = 23.0
    runtime.presentation_queue.put(_line("first"))
    runtime.presentation_queue.put(None)
    dispatched: list = []
    _presentation_worker(runtime, dispatched).run()

    assert dispatched == []
    assert service.current_turn().is_discarded()
    assert listening_asr.resumes, "the resume callback was never called"
    _wait_until(lambda: listening_asr.adapter.calls[-1] == "resume" and _running(listening_asr))


def test_an_interrupted_turn_resumes_listening_but_not_while_newer_input_waits(listening_asr):
    service = _runtime(Clock(0.0)).chat_turn_service
    pause = AsrTurnPause(listening_asr.controller)
    pause.attach(service)

    pause.hold_input()  # the user's message: its turn adopts the hold
    first = service.begin_turn()
    pause.hold_for_playback()
    assert not _running(listening_asr)
    pause.hold_input()  # the next message, submitted while the first still plays
    service.interrupt()

    assert first.is_cancelled()
    assert pause.holds()  # the newer input still holds the pause
    assert not _running(listening_asr)
    second = service.begin_turn()
    service.mark_generation_complete(second)
    service.mark_idle(second)
    _wait_until(lambda: _running(listening_asr))


def test_an_older_turn_ending_late_does_not_release_a_newer_turn(listening_asr):
    service = _runtime(Clock(0.0)).chat_turn_service
    pause = AsrTurnPause(listening_asr.controller)
    pause.attach(service)
    old = service.begin_turn()
    old_hold = pause.hold_for_turn(old.id)
    new = service.begin_turn()  # the old turn is superseded and lets go of its own hold
    new_hold = pause.hold_for_turn(new.id)
    pause.hold_for_turn(old.id)  # a late hold for an ended turn belongs to the open one

    pause.release(old_hold)
    pause.release(old_hold)
    service.mark_idle(old)

    assert pause.holds() == {new_hold}
    assert not _running(listening_asr)
    service.close()
    assert not pause.holds()
    _wait_until(lambda: _running(listening_asr))


@pytest.mark.parametrize("ending", ["completed", "silent", "failed", "expired", "interrupted", "closed"])
def test_every_terminal_state_releases_the_turn_pause(ending):
    asr = MagicMock()
    clock = Clock(0.0)
    service = _runtime(clock).chat_turn_service
    pause = AsrTurnPause(asr)
    pause.attach(service)
    turn = service.begin_turn(source=PERCEPTION_SOURCE, expires_at=20.0)
    pause.hold_for_turn(turn.id)

    if ending in {"completed", "silent", "failed"}:
        if ending != "completed":
            from core.messaging.turn_lifecycle import TurnOutcome

            service.note_outcome(turn, TurnOutcome(ending))
        service.mark_generation_complete(turn)
        service.mark_idle(turn)
    elif ending == "expired":
        clock.now = 23.0
        service.admit_presentation(turn)
    elif ending == "interrupted":
        service.interrupt()
    else:
        service.close()

    assert service.turn_outcome(turn.id).value == ending
    assert not pause.holds()
    asr.reply_finished.assert_called()


def test_input_that_never_becomes_a_turn_lets_go_of_its_hold():
    asr = MagicMock()
    pause = AsrTurnPause(asr)

    pause.hold_input()
    pause.reply_finished()  # a reply finishing elsewhere does not drop the user's waiting input
    assert pause.holds()
    pause.drop_input()

    assert not pause.holds()
    asr.reply_finished.assert_called_once_with()


def test_speech_the_session_does_not_accept_lets_go_of_its_hold():
    asr = MagicMock()
    wiring = stream_wiring._StreamingSessionWiring(
        args=SimpleNamespace(history=""),
        config=SimpleNamespace(),
        startup=SimpleNamespace(llm_manager=SimpleNamespace(), tts_manager=None),
        transport=SimpleNamespace(emit=MagicMock()),
        runtime=SimpleNamespace(input_queue=None, presentation_queue=None, ui_worker=None),
        ui_updates=SimpleNamespace(post_notification=MagicMock()),
        chat_turn_service=SimpleNamespace(options=SimpleNamespace(batch_enabled=False)),
        shutdown_session=MagicMock(),
        translate=lambda key, **_kwargs: key,
        create_asr_adapter=MagicMock(),
        save_history=MagicMock(),
    )
    wiring.asr_pause = AsrTurnPause(asr)

    assert wiring._submit_asr_text("hello") is False  # no input sink yet

    assert not wiring.asr_pause.holds()
    asr.pause_for_turn.assert_called_once_with()
    asr.reply_finished.assert_called_once_with()
