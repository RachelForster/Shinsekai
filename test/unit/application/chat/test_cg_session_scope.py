"""A background CG survives its turn and dies with its session state (C01).

Driven through the media worker's real turn-bound queue (``DialogMediaWorker._dispatch_with_cancel``)
with a blocking T2I, as the review reproduced it.
"""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.presentation.handlers.cg_media import CgMediaHandler
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.chat.runtime import stream_wiring
from application.runtime.turn_output import clear_turn_output
from application.runtime.workers import DialogMediaWorker
from core.messaging.queue import ClearableQueue
from test.unit.application.chat.test_cg_media import _BlockingT2i, _cg, _director, _drain
from test.unit.application.test_turn_schedule_workers import _presentation_worker

pytestmark = pytest.mark.unit


def _start_picture(runtime):
    t2i = _BlockingT2i()
    runtime.t2i_manager = t2i
    handler = CgMediaHandler(_director(None))
    worker = DialogMediaWorker(runtime.dialog_queue, runtime.presentation_queue)
    worker.dialog_media_dispatcher = DialogMediaDispatcher([handler])
    turn = runtime.chat_turn_service.begin_turn()
    worker._dispatch_with_cancel(_cg(turn_id=turn.id), turn)
    assert t2i.started.wait(5)
    return t2i, handler, turn


def _finish(runtime, t2i, handler) -> list:
    t2i.release.set()
    assert handler.wait_idle(5)
    return _drain(runtime.presentation_queue)


def _present(runtime) -> list:
    runtime.presentation_queue.put(None)
    dispatched: list = []
    _presentation_worker(runtime, dispatched).run()
    return dispatched


def _new_turn(service, turn) -> None:
    service.mark_generation_complete(turn)
    service.mark_idle(turn)
    service.begin_turn()


@pytest.mark.parametrize("ending", ["interrupt_then_new_turn", "turn_change"])
def test_a_picture_still_on_its_way_is_shown_in_the_same_session(mock_app_runtime, ending):
    service = mock_app_runtime.chat_turn_service
    t2i, handler, turn = _start_picture(mock_app_runtime)

    if ending == "interrupt_then_new_turn":
        service.interrupt()
        service.begin_turn()
    else:
        _new_turn(service, turn)
    shown = _finish(mock_app_runtime, t2i, handler)

    assert [(item.name, item.audio_path) for item in shown] == [("CG", "cg.png")]
    assert shown[0].turn_id == turn.id and shown[0].session_epoch is not None


def test_a_picture_whose_turn_the_scheduler_discarded_is_not_enqueued(mock_app_runtime):
    t2i, handler, turn = _start_picture(mock_app_runtime)

    mock_app_runtime.chat_turn_service.admit_presentation(turn)  # still current: passes
    turn.discarded.set()

    assert _finish(mock_app_runtime, t2i, handler) == []


@pytest.mark.parametrize("ending", ["close", "revert", "clear", "reroll"])
def test_close_revert_or_clear_drops_the_picture_and_its_notices(mock_app_runtime, ending):
    service = mock_app_runtime.chat_turn_service
    t2i, handler, _turn = _start_picture(mock_app_runtime)
    t2i.path = ""  # it would fail: the failure notice is dropped too

    if ending == "close":
        service.close()
    else:
        wiring = stream_wiring._StreamingSessionWiring.__new__(stream_wiring._StreamingSessionWiring)
        wiring.asr_pause = SimpleNamespace(drop_input=lambda: None)
        wiring.chat_turn_service = service
        wiring._on_history_mutated(ending)

    assert _finish(mock_app_runtime, t2i, handler) == []
    mock_app_runtime.ui_update_manager.hide_busy_bar.assert_called()  # its busy indicator goes too


def test_a_finished_picture_waiting_to_be_shown_survives_an_interrupt(mock_app_runtime):
    queue = ClearableQueue()
    mock_app_runtime.presentation_queue = queue
    service = mock_app_runtime.chat_turn_service
    t2i, handler, _turn = _start_picture(mock_app_runtime)
    t2i.release.set()
    assert handler.wait_idle(5)
    queue.put(_cg("a line of the interrupted turn"))  # turn-bound output

    clear_turn_output(queue)  # what an interrupt does to the presentation queue
    service.interrupt()

    assert [(item.name, item.audio_path) for item in _present(mock_app_runtime)] == [("CG", "cg.png")]


def test_a_picture_from_before_a_revert_waiting_in_the_queue_is_not_shown(mock_app_runtime):
    service = mock_app_runtime.chat_turn_service
    t2i, handler, _turn = _start_picture(mock_app_runtime)
    t2i.release.set()
    assert handler.wait_idle(5)

    service.invalidate_output()

    assert _present(mock_app_runtime) == []


def test_selective_clear_keeps_order_and_accounts_for_dropped_items():
    queue = ClearableQueue()
    for value in ("a", "keep-1", "b", "keep-2"):
        queue.put(value)

    queue.clear(keep=lambda item: item.startswith("keep"))

    assert queue.unfinished_tasks == 2
    assert [queue.get_nowait(), queue.get_nowait()] == ["keep-1", "keep-2"]
    plain: Queue = Queue()
    clear_turn_output(plain)  # nothing to clear on a plain queue
    calls = []
    clear_turn_output(SimpleNamespace(clear=lambda: calls.append("all")))
    assert calls == ["all"]
    clear_turn_output(MagicMock(spec=[]))
