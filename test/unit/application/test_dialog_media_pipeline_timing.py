"""One step against two: when the lines of a reply are ready and when their voices start.

Fake director and speech synthesis with fixed delays stand in for the models; the reply's lines
arrive one by one, as the streamed reply yields them. A line's voice starts when it is ready and
the line before it finished playing. The test runs the comparison at a fifth of the delays; for the
full-size numbers in the phase 10 report run::

    python -m test.unit.application.test_dialog_media_pipeline_timing
"""

from __future__ import annotations

from dataclasses import dataclass
import threading
import time
from typing import Any

import pytest

from application.chat.presentation.handlers.prepared import PreparedItem
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.runtime.context import get_app_runtime
from application.runtime.workers import DialogMediaWorker
from sdk.handlers import MessageHandler
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _runtime,
)

pytestmark = pytest.mark.unit


@dataclass(frozen=True)
class Delays:
    director: float = 0.3
    voice: float = 0.5
    llm_gap: float = 0.2
    """Between two lines of the streamed reply."""
    playback: float = 0.6
    """How long each line's voice plays."""
    lines: int = 5

    def scaled(self, factor: float) -> Delays:
        return Delays(
            self.director * factor, self.voice * factor, self.llm_gap * factor, self.playback * factor, self.lines
        )


@dataclass(frozen=True)
class Timeline:
    ready: tuple[float, ...]
    """Seconds from the first line's arrival until each line's voice reached the presentation queue."""
    voice: tuple[float, ...]
    """Seconds from the first line's arrival until each line's voice starts playing."""


class _Timed(MessageHandler):
    def __init__(self, delays: Delays) -> None:
        self.delays = delays

    def can_handle(self, _msg: Any) -> bool:
        return True

    def prepare(self, msg: LLMDialogMessage) -> PreparedItem:
        time.sleep(self.delays.director)
        queue = get_app_runtime().presentation_queue

        def voice() -> None:
            time.sleep(self.delays.voice)
            queue.put(PresentationMessage(name="Alice", text=msg.text, audio_path="v.wav", dialog_id=msg.dialog_id))

        return PreparedItem(voice)

    def handle(self, msg: LLMDialogMessage) -> None:
        self.prepare(msg).run()


def measure(delays: Delays, *, pipelined: bool) -> Timeline:
    runtime = _runtime(Clock())
    turn = runtime.chat_turn_service.begin_turn()
    worker = DialogMediaWorker(runtime.dialog_queue, runtime.presentation_queue, pipelined=pipelined)
    worker._init_app = lambda: None
    worker.dialog_media_dispatcher = DialogMediaDispatcher([_Timed(delays)])
    thread = threading.Thread(target=worker.run, daemon=True)
    thread.start()
    start = time.perf_counter()

    def stream_reply() -> None:
        for index in range(delays.lines):
            time.sleep(max(0.0, start + index * delays.llm_gap - time.perf_counter()))
            runtime.dialog_queue.put(
                LLMDialogMessage(name="Alice", text=f"line {index}", turn_id=turn.id, dialog_id=f"d-{index}")
            )

    threading.Thread(target=stream_reply, daemon=True).start()
    ready = []
    for index in range(delays.lines):
        out = runtime.presentation_queue.get(timeout=30)
        assert out.dialog_id == f"d-{index}"
        ready.append(time.perf_counter() - start)
    runtime.dialog_queue.put(None)
    thread.join(5)
    voice: list[float] = []
    playing_until = 0.0
    for when in ready:
        voice.append(max(when, playing_until))
        playing_until = voice[-1] + delays.playback
    return Timeline(tuple(ready), tuple(voice))


def test_two_stages_make_the_later_lines_ready_sooner_and_the_first_no_later() -> None:
    delays = Delays().scaled(0.2)  # director 60 ms, voice 100 ms, 40 ms between lines

    one_step = measure(delays, pipelined=False)
    two_stages = measure(delays, pipelined=True)

    # The first line needs its director and its voice either way.
    assert two_stages.ready[0] < one_step.ready[0] + 0.05
    # One step: 5 x (60 + 100) = 800 ms; two stages: 60 + 5 x 100 = 560 ms.
    assert two_stages.ready[-1] < 0.9 * one_step.ready[-1]
    assert two_stages.voice[-1] < one_step.voice[-1]


def _report(delays: Delays, runs: int = 3) -> str:
    rows = []
    for pipelined in (False, True):
        timelines = [measure(delays, pipelined=pipelined) for _ in range(runs)]
        best = min(timelines, key=lambda timeline: timeline.ready[-1])
        rows.append(
            f"{'two stages' if pipelined else 'one step  '}  first ready {best.ready[0] * 1000:6.0f} ms"
            f"  last ready {best.ready[-1] * 1000:6.0f} ms  first voice {best.voice[0] * 1000:6.0f} ms"
            f"  last voice {best.voice[-1] * 1000:6.0f} ms"
            f"  ready {', '.join(f'{when * 1000:.0f}' for when in best.ready)}"
        )
    head = (
        f"director {delays.director * 1000:.0f} ms, voice {delays.voice * 1000:.0f} ms, "
        f"{delays.llm_gap * 1000:.0f} ms between lines, playback {delays.playback * 1000:.0f} ms, "
        f"{delays.lines} lines (best of {runs})"
    )
    return "\n".join([head, *rows])


if __name__ == "__main__":
    from application.runtime.context import set_app_runtime

    print(_report(Delays()))
    print(_report(Delays(playback=1.5)))
    print(_report(Delays(director=0.8, voice=0.3)))
    set_app_runtime(None)
