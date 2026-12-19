"""The two-stage media worker keeps item order, drops an interrupted turn in both stages and
sends no more director requests than one step did (phase 10)."""

from __future__ import annotations

import threading
import time
from typing import Any

import pytest

from application.chat.dialog_media.director_requests import ANSWERED, BUSY, MAX_IN_FLIGHT, DirectorRequests
from application.chat.presentation.handlers.prepared import PreparedItem
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.runtime.context import get_app_runtime
from application.runtime.line_order import ORDER_HELD_EVENT
from application.runtime.workers import DialogMediaWorker
from sdk.handlers import MessageHandler
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _runtime,
)

pytestmark = pytest.mark.unit


def _out(msg: LLMDialogMessage) -> PresentationMessage:
    return PresentationMessage(name=msg.name, text=msg.text, audio_path="", asset_id="0", dialog_id=msg.dialog_id)


class _Lines(MessageHandler):
    """Lines of "npc" are shown while they are prepared; the others are shown by their voice step."""

    def __init__(self) -> None:
        self.prepared: list[str] = []
        self.voiced: list[str] = []
        self.released: list[str] = []  # voiced or dropped: the busy indicator goes
        self.voice_gates: dict[str, threading.Event] = {}
        self.prepare_gates: dict[str, threading.Event] = {}
        self.started: dict[str, threading.Event] = {}

    def _started(self, key: str) -> threading.Event:
        return self.started.setdefault(key, threading.Event())

    def can_handle(self, _msg: Any) -> bool:
        return True

    def prepare(self, msg: LLMDialogMessage) -> PreparedItem | None:
        self._started(f"prepare:{msg.text}").set()
        gate = self.prepare_gates.get(msg.text)
        if gate is not None:
            assert gate.wait(5)
        self.prepared.append(msg.text)
        queue = get_app_runtime().presentation_queue
        if msg.name == "npc":
            queue.put(_out(msg))
            self._started("npc shown").set()
            return None

        def voice() -> None:
            self._started(f"voice:{msg.text}").set()
            voice_gate = self.voice_gates.get(msg.text)
            if voice_gate is not None:
                assert voice_gate.wait(5)
            self.voiced.append(msg.text)
            queue.put(_out(msg))

        return PreparedItem(voice, release=lambda: self.released.append(msg.text))

    def handle(self, msg: LLMDialogMessage) -> None:
        prepared = self.prepare(msg)
        if prepared is not None:
            prepared.run()


def _worker(runtime, handler: MessageHandler, **kwargs: Any) -> DialogMediaWorker:
    worker = DialogMediaWorker(runtime.dialog_queue, runtime.presentation_queue, **kwargs)
    worker._init_app = lambda: None
    worker.dialog_media_dispatcher = DialogMediaDispatcher([handler])
    return worker


def _start(worker: DialogMediaWorker) -> threading.Thread:
    thread = threading.Thread(target=worker.run, daemon=True)
    thread.start()
    return thread


def _stop(worker: DialogMediaWorker, thread: threading.Thread) -> None:
    worker.dialog_queue.put(None)
    thread.join(5)
    assert not thread.is_alive()


def _line(turn, text: str, name: str = "Alice") -> LLMDialogMessage:
    return LLMDialogMessage(name=name, text=text, asset_id="0", turn_id=turn.id, dialog_id=f"d-{text}")


def _eventually(check, timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while not check():
        assert time.monotonic() < deadline, "timed out"
        time.sleep(0.01)


def _drain(queue) -> list[PresentationMessage]:
    items = []
    while not queue.empty():
        items.append(queue.get_nowait())
    return items


def test_a_later_line_ready_first_is_still_shown_after_the_lines_before_it(caplog) -> None:
    caplog.set_level("INFO")
    runtime = _runtime(Clock())
    turn = runtime.chat_turn_service.begin_turn()
    handler = _Lines()
    # Line 1 is voiced only after line 2 was prepared and put out: it can only pass with two stages.
    handler.voice_gates["one"] = handler._started("npc shown")
    for message in (_line(turn, "one"), _line(turn, "two", name="npc"), _line(turn, "three")):
        runtime.dialog_queue.put(message)
    runtime.dialog_queue.put(None)

    _worker(runtime, handler).run()

    shown = _drain(runtime.presentation_queue)
    assert [out.text for out in shown] == ["one", "two", "three"]
    assert [out.turn_id for out in shown] == [turn.id] * 3
    assert [out.segment_index for out in shown] == [0, 0, 0]
    assert runtime.dialog_queue.unfinished_tasks == 0
    [held] = [record for record in caplog.records if getattr(record, "event", "") == ORDER_HELD_EVENT]
    assert (held.dialog_id, held.outputs, held.released) == ("d-two", 1, True)
    assert "two" not in held.getMessage()  # identifiers only, never the line


def test_one_step_mode_shows_the_same_lines_in_the_same_order() -> None:
    runtime = _runtime(Clock())
    turn = runtime.chat_turn_service.begin_turn()
    handler = _Lines()
    for message in (_line(turn, "one"), _line(turn, "two", name="npc"), _line(turn, "three")):
        runtime.dialog_queue.put(message)
    runtime.dialog_queue.put(None)

    _worker(runtime, handler, pipelined=False).run()

    assert [out.text for out in _drain(runtime.presentation_queue)] == ["one", "two", "three"]
    assert handler.prepared == ["one", "two", "three"]


def test_an_interrupt_drops_the_old_turn_in_both_stages() -> None:
    runtime = _runtime(Clock())
    service = runtime.chat_turn_service
    old = service.begin_turn()
    handler = _Lines()
    release = threading.Event()
    handler.voice_gates["one"] = release
    handler.prepare_gates["two"] = release
    worker = _worker(runtime, handler)
    thread = _start(worker)
    try:
        runtime.dialog_queue.put(_line(old, "one"))
        runtime.dialog_queue.put(_line(old, "two"))
        assert handler._started("voice:one").wait(5)  # stage 2 voices line 1
        assert handler._started("prepare:two").wait(5)  # stage 1 prepares line 2 meanwhile

        service.interrupt()
        new = service.begin_turn()
        runtime.dialog_queue.put(_line(new, "four"))
        shown = runtime.presentation_queue.get(timeout=5)
    finally:
        release.set()
        _stop(worker, thread)

    assert (shown.text, shown.turn_id) == ("four", new.id)
    _eventually(lambda: {"one", "two"} <= set(handler.released))  # the given-up steps end on their own threads
    assert _drain(runtime.presentation_queue) == []  # nothing of the old turn leaked, from either stage
    assert "two" not in handler.voiced  # prepared too late: dropped, never voiced
    assert runtime.dialog_queue.unfinished_tasks == 0


def test_an_item_of_a_turn_that_is_no_longer_current_is_skipped_when_its_turn_to_run_comes() -> None:
    runtime = _runtime(Clock())
    service = runtime.chat_turn_service
    old = service.begin_turn()
    handler = _Lines()
    release = threading.Event()
    handler.voice_gates["one"] = release
    worker = _worker(runtime, handler)
    thread = _start(worker)
    try:
        runtime.dialog_queue.put(_line(old, "one"))
        runtime.dialog_queue.put(_line(old, "two"))
        assert handler._started("voice:one").wait(5)
        _eventually(lambda: "two" in handler.prepared)  # line 2 is prepared and waits for stage 2
        service.begin_turn()  # a newer turn begins without cancelling the old one
        release.set()
        assert runtime.presentation_queue.get(timeout=5).text == "one"  # began before: it goes on
    finally:
        release.set()
        _stop(worker, thread)

    assert handler.voiced == ["one"] and handler.released == ["one", "two"]
    assert runtime.presentation_queue.empty()


class _CountingLlm:
    def __init__(self, *, delay: float = 0.0) -> None:
        self.lock = threading.Lock()
        self.live = 0
        self.most = 0
        self.requests = 0
        self.delay = delay
        self.release = threading.Event()
        self.started = threading.Semaphore(0)

    def chat(self, _messages: Any, stream: bool = False, **_kwargs: Any) -> str:
        with self.lock:
            self.requests += 1
            self.live += 1
            self.most = max(self.most, self.live)
        self.started.release()
        try:
            if self.delay:
                time.sleep(self.delay)
            else:
                assert self.release.wait(5)
            return "{}"
        finally:
            with self.lock:
                self.live -= 1

    def cancel(self) -> None:
        pass


class _Directed(MessageHandler):
    """Each line asks the director while it is prepared, then is voiced."""

    def __init__(self, requests: DirectorRequests) -> None:
        self.requests = requests
        self.outcomes: dict[str, str] = {}

    def can_handle(self, _msg: Any) -> bool:
        return True

    def prepare(self, msg: LLMDialogMessage) -> PreparedItem:
        self.outcomes[msg.text] = self.requests.ask(None, lambda: ("system", "user")).outcome
        queue = get_app_runtime().presentation_queue

        def voice() -> None:
            time.sleep(0.02)
            queue.put(_out(msg))

        return PreparedItem(voice)


@pytest.fixture
def _no_feature_route(monkeypatch):
    monkeypatch.setattr(
        "application.chat.dialog_media.director_requests.resolve_feature_llm_factory_kwargs", lambda *_: {}
    )


def _director(llm: _CountingLlm) -> DirectorRequests:
    return DirectorRequests(
        name="stage_cues", feature="stage_cues", call_event="stage_cues.call", adapter_factory=lambda _c: llm,
        timeout=5.0,
    )


def test_the_media_stage_keeps_one_live_director_request_at_a_time(_no_feature_route) -> None:
    runtime = _runtime(Clock())
    turn = runtime.chat_turn_service.begin_turn()
    llm = _CountingLlm(delay=0.03)
    handler = _Directed(_director(llm))
    for index in range(6):
        runtime.dialog_queue.put(_line(turn, f"line{index}"))
    runtime.dialog_queue.put(None)

    _worker(runtime, handler).run()

    assert [out.text for out in _drain(runtime.presentation_queue)] == [f"line{index}" for index in range(6)]
    assert list(handler.outcomes.values()) == [ANSWERED] * 6
    assert llm.most == 1


def test_interrupts_never_put_more_director_requests_in_flight_than_the_cap(_no_feature_route) -> None:
    runtime = _runtime(Clock())
    service = runtime.chat_turn_service
    llm = _CountingLlm()  # every request hangs until released, also after it was given up
    handler = _Directed(_director(llm))
    worker = _worker(runtime, handler)
    thread = _start(worker)
    try:
        for index in range(MAX_IN_FLIGHT):
            runtime.dialog_queue.put(_line(service.begin_turn(), f"given-up{index}"))
            assert llm.started.acquire(timeout=5)
            service.interrupt()
        last = service.begin_turn()
        runtime.dialog_queue.put(_line(last, "busy"))
        shown = runtime.presentation_queue.get(timeout=5)
    finally:
        llm.release.set()
        _stop(worker, thread)

    assert (shown.text, shown.turn_id) == ("busy", last.id)  # voiced without the director
    assert llm.requests == MAX_IN_FLIGHT and llm.most == MAX_IN_FLIGHT
    assert handler.outcomes["busy"] == BUSY
