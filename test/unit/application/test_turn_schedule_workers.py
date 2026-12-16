"""The workers apply the scheduler's dequeue and first-output checkpoints."""

from __future__ import annotations

from queue import Empty, Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.workers import LLMWorker, PresentationWorker
from core.chat_history.models import PERCEPTION_SOURCE
from core.messaging.queue import ClearableQueue
from core.messaging.chat_turn_service import ChatTurnService
from sdk.messages import (
    AGENT_REPORT_SOURCE,
    PLUGIN_PROMPT_SOURCE,
    PresentationMessage,
    UserInputMessage,
)

pytestmark = pytest.mark.unit

LINE = '{"character_name":"Alice","speech":"Hi","sprite":"0"}'


class Clock:
    def __init__(self, now: float = 0.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context as runtime_context

    saved = getattr(runtime_context, "_runtime", None)
    runtime_context._runtime = None
    yield
    runtime_context._runtime = saved


def _runtime(clock: Clock, **service_kwargs) -> AppRuntime:
    runtime = AppRuntime(
        config=MagicMock(),
        ui_update_manager=MagicMock(chat_history=[]),
        llm_manager=MagicMock(),
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=Queue(),
        dialog_queue=Queue(),
        presentation_queue=ClearableQueue(),
        text_processor=MagicMock(),
        opencc=SimpleNamespace(convert=lambda value: value),
    )

    def deliver(text: str, **kwargs) -> None:
        runtime.user_input_queue.put(UserInputMessage(text=text, **kwargs))

    runtime.chat_turn_service = ChatTurnService(sink=deliver, clock=clock, **service_kwargs)
    runtime.config.config.api_config.is_streaming = False
    set_app_runtime(runtime)
    return runtime


def _run_llm_worker(runtime: AppRuntime, *messages: UserInputMessage) -> Queue:
    inputs: Queue = Queue()
    for message in messages:
        inputs.put(message)
    inputs.put(None)
    LLMWorker(inputs, runtime.dialog_queue).run()
    assert inputs.unfinished_tasks == 0
    return inputs


def test_llm_worker_drops_a_turn_that_expired_in_the_input_queue() -> None:
    clock = Clock(30.0)
    runtime = _runtime(clock)

    _run_llm_worker(
        runtime,
        UserInputMessage(text="look", source=PLUGIN_PROMPT_SOURCE, expires_at=20.0),
    )

    runtime.llm_manager.chat.assert_not_called()
    assert runtime.dialog_queue.empty()
    assert runtime.chat_turn_service.current_turn().id == 0
    assert runtime.chat_turn_service.is_active() is False


def test_llm_worker_drops_chatter_under_do_not_disturb_but_not_user_input() -> None:
    clock = Clock(0.0)
    runtime = _runtime(clock)
    runtime.llm_manager.chat.return_value = LINE
    runtime.chat_turn_service.set_quiet_for(600)

    _run_llm_worker(
        runtime,
        UserInputMessage(text="chat", source=PLUGIN_PROMPT_SOURCE, expires_at=60.0),
        UserInputMessage(text="hello"),
    )

    assert [call.args[0] for call in runtime.llm_manager.chat.call_args_list] == ["hello"]


def test_llm_worker_hands_source_and_expiry_to_the_turn() -> None:
    clock = Clock(10.0)
    runtime = _runtime(clock)
    runtime.llm_manager.chat.return_value = LINE

    _run_llm_worker(
        runtime,
        UserInputMessage(text="nudge", source=PLUGIN_PROMPT_SOURCE, expires_at=70.0),
    )

    turn = runtime.chat_turn_service.current_turn()
    assert (turn.source, turn.expires_at) == (PLUGIN_PROMPT_SOURCE, 70.0)
    assert runtime.dialog_queue.get_nowait().turn_id == turn.id


def _stream_then(action):
    def chat(*_args, **_kwargs):
        yield '{"dialog":[' + LINE + ","
        action()
        yield '{"character_name":"Alice","speech":"More","sprite":"0"}]}'

    return chat


def test_discarded_turn_commits_nothing_to_history() -> None:
    clock = Clock(0.0)
    runtime = _runtime(clock)
    runtime.config.config.api_config.is_streaming = True
    runtime.llm_manager.chat.side_effect = _stream_then(
        lambda: runtime.chat_turn_service.set_quiet_for(600)
    )

    _run_llm_worker(
        runtime,
        UserInputMessage(text="chat", source=PLUGIN_PROMPT_SOURCE, expires_at=60.0),
    )

    turn = runtime.chat_turn_service.current_turn()
    assert turn.is_cancelled() and turn.is_discarded()
    runtime.llm_manager.add_message.assert_not_called()


def test_user_interrupt_still_commits_the_streamed_prefix() -> None:
    runtime = _runtime(Clock(0.0))
    runtime.config.config.api_config.is_streaming = True
    runtime.llm_manager.chat.side_effect = _stream_then(runtime.chat_turn_service.interrupt)

    _run_llm_worker(runtime, UserInputMessage(text="hello"))

    runtime.llm_manager.add_message.assert_called_once()
    assert runtime.llm_manager.add_message.call_args.args[0] == "assistant"


def _presentation_worker(runtime: AppRuntime, dispatched: list) -> PresentationWorker:
    worker = PresentationWorker(runtime.presentation_queue)
    worker._init_app = lambda: None
    worker.ui_update_manager = runtime.ui_update_manager
    worker.dialog_channel = None
    worker.ui_out_dispatcher = SimpleNamespace(dispatch=dispatched.append)
    return worker


def _line(text: str) -> PresentationMessage:
    return PresentationMessage(audio_path="", name="Alice", text=text, asset_id="0", effect="")


def test_presentation_discards_a_perception_turn_that_expired_while_it_was_prepared() -> None:
    """Admitted by the input worker at 19 s, first line ready at 23 s: nothing is shown."""
    clock = Clock(0.0)
    stopped: list[str] = []
    runtime = _runtime(clock, stop_playback=lambda: stopped.append("stop"))
    service = runtime.chat_turn_service
    service.schedule_turn("look", source=PERCEPTION_SOURCE)
    expires_at = runtime.user_input_queue.get_nowait().expires_at
    clock.now = 19.0
    assert service.admit_dequeued(source=PERCEPTION_SOURCE, expires_at=expires_at)
    turn = service.begin_turn(source=PERCEPTION_SOURCE, expires_at=expires_at)
    clock.now = 23.0
    runtime.presentation_queue.put(_line("first"))
    runtime.presentation_queue.put(None)
    dispatched: list = []

    _presentation_worker(runtime, dispatched).run()

    assert dispatched == []
    assert turn.is_discarded()
    assert stopped == ["stop"]
    runtime.ui_update_manager.replay_recorder.record_message.assert_not_called()


def test_presentation_lets_a_fresh_chatter_turn_play_through() -> None:
    clock = Clock(0.0)
    runtime = _runtime(clock)
    service = runtime.chat_turn_service
    turn = service.begin_turn(source=PERCEPTION_SOURCE, expires_at=20.0)
    runtime.presentation_queue.put(_line("first"))
    runtime.presentation_queue.put(None)
    dispatched: list = []

    clock.now = 5.0
    _presentation_worker(runtime, dispatched).run()
    clock.now = 25.0  # expired after its first line: the rest still plays
    runtime.presentation_queue.put(_line("second"))
    runtime.presentation_queue.put(None)
    _presentation_worker(runtime, dispatched).run()

    assert [message.text for message in dispatched] == ["first", "second"]
    assert not turn.is_cancelled()


def test_presentation_idle_loop_delivers_a_turn_whose_trigger_was_missed(monkeypatch) -> None:
    queued = {"input": True}
    runtime = _runtime(Clock(0.0), has_queued_input=lambda: queued["input"])
    runtime.chat_turn_service.schedule_turn("report", source=AGENT_REPORT_SOURCE)
    assert runtime.user_input_queue.empty()  # the input worker was still finishing a turn
    queued["input"] = False
    worker = _presentation_worker(runtime, [])
    real_get = worker.presentation_queue.get
    timeouts = iter([True])

    def get(timeout=None):
        if next(timeouts, False):
            raise Empty  # one idle tick, then stop the worker
        runtime.presentation_queue.put(None)
        return real_get(timeout=timeout)

    monkeypatch.setattr(worker.presentation_queue, "get", get)
    worker.run()

    message = runtime.user_input_queue.get_nowait()
    assert (message.text, message.source) == ("report", AGENT_REPORT_SOURCE)
