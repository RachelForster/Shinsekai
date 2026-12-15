"""P02: every timing is attributed to the turn, dialog item, segment and playback it measures.

Each scenario runs the real workers or the real playback controller under a fake clock; the probe
is the process-wide one, reset and put on the fake clock for the test.
"""

from __future__ import annotations

import logging
from queue import Queue
import threading
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from application.chat.dialog_media.tts_plan import PlannedTtsSegment, TtsPlan, execute_tts_plan
from application.runtime import turn_latency
from application.runtime.turn_latency import STAGE_CUES_CALL_EVENT, TTS_SEGMENT_EVENT, log_timed_call
from application.runtime.workers.dialog_media_worker import DialogMediaWorker
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


class Clock:
    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context

    saved = getattr(context, "_runtime", None)
    context._runtime = None
    yield
    context._runtime = saved


@pytest.fixture
def clock(monkeypatch, caplog) -> Clock:
    """The process probe on a fake clock, reset before and after the test."""
    fake = Clock()
    probe = turn_latency.latency_probe
    monkeypatch.setattr(probe, "_clock", fake)
    probe.reset()
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    yield fake
    probe.reset()


def _events(caplog: pytest.LogCaptureFixture, event: str) -> list[logging.LogRecord]:
    return [record for record in caplog.records if getattr(record, "event", "") == event]


def _plan(*texts: str) -> TtsPlan:
    return TtsPlan(
        character_name="Alice",
        model_switch_payload={},
        segments=tuple(PlannedTtsSegment(text=text, ref_audio_path="", prompt_text="", prompt_lang="") for text in texts),
    )


def test_director_and_voice_timings_of_an_older_turn_keep_its_identity(clock, caplog) -> None:
    """The media worker prepares turn 1's item after turn 2 began: both timings are turn 1's."""
    probe = turn_latency.latency_probe
    probe.begin_turn(1, source="user")
    probe.begin_turn(2, source="user")  # the turn in progress while the older item is prepared
    manager = SimpleNamespace(tts_adapter=None, switch_model=Mock(), generate_tts=lambda text, **_kwargs: "a.wav")

    def prepare(_item) -> None:
        log_timed_call(STAGE_CUES_CALL_EVENT, 0.25, outcome="ok")
        list(execute_tts_plan(_plan("hello"), manager=manager, manage_session=False))

    worker = DialogMediaWorker(Queue(), Queue())
    worker.dialog_media_dispatcher = SimpleNamespace(dispatch=prepare)
    item = LLMDialogMessage(character_name="Alice", speech="hello", turn_id=1, dialog_id="d-1")

    worker._dispatch_with_cancel(item, SimpleNamespace(cancelled=threading.Event()))

    [cue] = _events(caplog, STAGE_CUES_CALL_EVENT)
    [clip] = _events(caplog, TTS_SEGMENT_EVENT)
    for record in (cue, clip):
        assert (record.turn_seq, record.cold_start) == (1, True)  # before the fix: turn 2's (2, False)
        assert (record.turn_id, record.dialog_id) == (1, "d-1")


def test_a_timing_outside_any_item_is_unbound_rather_than_the_current_turn(clock, caplog) -> None:
    turn_latency.latency_probe.begin_turn(1, source="user")

    log_timed_call(STAGE_CUES_CALL_EVENT, 0.1, outcome="ok")  # e.g. a gateway synthesis for the bridge

    [record] = _events(caplog, STAGE_CUES_CALL_EVENT)
    assert (record.turn_seq, record.cold_start) == (None, None)  # before the fix: turn 1's (1, True)
    assert record.turn_id is None
