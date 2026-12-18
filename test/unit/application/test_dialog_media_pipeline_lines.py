"""Real character lines through the two-stage media worker: Novel Theater order and the
performance record (phase 10)."""

from __future__ import annotations

from queue import Queue
import threading
import time
from types import SimpleNamespace
from typing import Any

import pytest

from application.chat.dialog_media.performance_record import PerformanceRecord
from application.chat.dialog_media import ResolvedSpriteAsset
from ai.llm.template.session import DirectorMaterial
from application.chat.dialog_media.direct_line import LineDirector
from application.chat.dialog_media.director.inputs.previous_performance import PreviousPerformanceInput
from application.chat.dialog_media.director.inputs.recent_dialogue import RecentDialogueInput
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler, get_dialog_media_handlers
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.novel_theater.turn_delivery import deliver_dialogs_to_stage
from application.runtime.line_order import ORDER_HELD_EVENT
from application.runtime.workers import DialogMediaWorker
from application.session_behavior.casting import CastingMap
from sdk.casting import CastBinding
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


class _Resolver:
    """Every sprite id is a sprite; "9" plays a fixed recording, so it cannot be a directed expression."""

    def candidates(self, _character: Any) -> tuple:
        return ()

    def resolve(self, _character: Any, _candidates: Any, result: Any) -> ResolvedSpriteAsset:
        asset_id = str(result.matches[0].asset_id) if getattr(result, "matches", ()) else "0"
        if asset_id == "9":
            return ResolvedSpriteAsset(
                asset_id="9", index=9, value={"path": "9.png"}, voice_type="preset", voice_path="fixed.wav"
            )
        return ResolvedSpriteAsset(asset_id=asset_id, index=int(asset_id), value={"path": f"{asset_id}.png"})


class _Voice:
    """Speech synthesis; a line's clip waits for its gate when it has one."""

    def __init__(self) -> None:
        self.gates: dict[str, threading.Event] = {}
        self.delays: dict[str, float] = {}
        self.spoken: list[str] = []

    def generate(self, request: Any):
        text = request.message.text
        gate = self.gates.get(text)
        while gate is not None and not gate.wait(0.01):
            if request.cancelled():
                return
        time.sleep(self.delays.get(text, 0.0))
        if request.cancelled():
            return
        self.spoken.append(text)
        yield f"{request.message.dialog_id}.wav"


def _run(worker: DialogMediaWorker) -> list:
    worker.dialog_queue.put(None)
    worker.run()
    shown = []
    while not worker.presentation_queue.empty():
        shown.append(worker.presentation_queue.get_nowait())
    return shown


def _novel_run(runtime: Any, *, pipelined: bool) -> tuple[Any, list]:
    runtime.dialog_queue, runtime.presentation_queue = Queue(), Queue()
    voice = _Voice()
    voice.delays["你终于来了。"] = 0.15  # the slow line: what comes after it is ready first
    casting = CastingMap((CastBinding(character_name="TestChar", display_name="叶文洁", aliases=("叶文洁",)),))
    dialogs = [
        {"character_name": "NARR", "speech": "夜色沉落。", "sprite": "-1"},
        {"character_name": "叶文洁", "speech": "你终于来了。", "sprite": "1"},
        {"character_name": "Guard", "speech": "站住！", "sprite": "-1"},  # unbound: shown while prepared
        {"character_name": "叶文洁", "speech": "这封信给你。", "sprite": "2"},
        {"character_name": "NARR", "speech": "风停了。", "sprite": "-1"},
    ]
    deliver_dialogs_to_stage(
        dialogs,
        dialog_queue=runtime.dialog_queue,
        presentation_queue=None,
        ui_updates=None,
        chat_turn_service=runtime.chat_turn_service,
        history_turn_id="novel-beat-1",
    )
    turn = runtime.chat_turn_service.current_turn()
    worker = DialogMediaWorker(runtime.dialog_queue, runtime.presentation_queue, pipelined=pipelined)
    worker._init_app = lambda: None
    worker.dialog_media_dispatcher = DialogMediaDispatcher(
        get_dialog_media_handlers(
            sprite_resolver=_Resolver(), tts_generation_strategy=voice, casting_map_provider=lambda: casting
        )
    )
    return turn, _run(worker)


def _held(caplog) -> list:
    return [record for record in caplog.records if getattr(record, "event", "") == ORDER_HELD_EVENT]


def _visible(outputs: list) -> list[tuple]:
    return [
        (out.name, out.display_name, out.text, out.asset_id, out.audio_path, out.dialog_id, out.segment_index)
        for out in outputs
    ]


def test_novel_theater_lines_show_in_the_same_order_with_the_same_content(mock_app_runtime, caplog) -> None:
    caplog.set_level("INFO")
    mock_app_runtime.tts_manager = SimpleNamespace(tts_adapter=None)

    serial_turn, serial = _novel_run(mock_app_runtime, pipelined=False)
    assert not _held(caplog)
    piped_turn, piped = _novel_run(mock_app_runtime, pipelined=True)

    assert [record.outputs for record in _held(caplog)] == [1]  # the guard's line was ready first and waited
    assert _visible(piped) == _visible(serial)
    assert [out.text for out in piped] == ["夜色沉落。", "你终于来了。", "站住！", "这封信给你。", "风停了。"]
    assert {out.turn_id for out in serial} == {serial_turn.id} and {out.turn_id for out in piped} == {piped_turn.id}
    assert mock_app_runtime.dialog_queue.unfinished_tasks == 0


class _StageCues:
    """The director: line one nods, line two jumps; it notes what it was told came before."""

    def __init__(self) -> None:
        self.previous: dict[str, str] = {}
        self.directed: dict[str, threading.Event] = {}

    def apply(self, _runtime: Any, message: LLMDialogMessage, *, context: Any, **_kwargs: Any) -> LLMDialogMessage:
        shown = context().parts
        self.previous[message.text] = next((part.text for part in shown if isinstance(part, DirectorMaterial) and part.id == "previous"), "")
        motion, sprite = {"one": ("nod", "1"), "two": ("jump", "2"), "three": ("tilt", "9")}[message.text]
        self.directed.setdefault(message.text, threading.Event()).set()
        return message.model_copy(update={"motion": motion, "asset_id": sprite})


def _performing(runtime: Any, record: PerformanceRecord, heard: set[str]) -> tuple[CharacterMediaHandler, _Voice]:
    record.bind(lambda _turn_id: set(heard))
    runtime.performances = record
    runtime.tts_manager = SimpleNamespace(tts_adapter=object())
    voice = _Voice()
    director = LineDirector(
        _StageCues(),
        inputs=(RecentDialogueInput(reader=lambda _runtime: ()), PreviousPerformanceInput()),
    )
    return CharacterMediaHandler(tts_generation_strategy=voice, sprite_resolver=_Resolver(), director=director), voice


def _character_line(turn: Any, text: str) -> LLMDialogMessage:
    return LLMDialogMessage(name="TestChar", text=text, asset_id="0", turn_id=turn.id, dialog_id=f"d-{text}")


def test_the_performance_record_keeps_only_lines_that_were_heard(mock_app_runtime) -> None:
    record = PerformanceRecord()
    heard: set[str] = set()
    handler, voice = _performing(mock_app_runtime, record, heard)
    stage_cues = handler.director.stage_cues
    voice.gates["one"] = stage_cues.directed.setdefault("two", threading.Event())  # line 2 is directed meanwhile
    voice.gates["two"] = threading.Event()  # line 2 is still being voiced when the user interrupts
    service = mock_app_runtime.chat_turn_service
    turn = service.begin_turn()
    worker = DialogMediaWorker(mock_app_runtime.dialog_queue, mock_app_runtime.presentation_queue)
    worker._init_app = lambda: None
    worker.dialog_media_dispatcher = DialogMediaDispatcher([handler])
    thread = threading.Thread(target=worker.run, daemon=True)
    thread.start()
    try:
        for text in ("one", "two", "three"):
            mock_app_runtime.dialog_queue.put(_character_line(turn, text))
        shown = mock_app_runtime.presentation_queue.get(timeout=5)
        heard.add(shown.dialog_id)  # the ledger: line 1 was heard
        service.interrupt()
    finally:
        voice.gates["two"].set()
        mock_app_runtime.dialog_queue.put(None)
        thread.join(5)

    character_id = str(getattr(mock_app_runtime.config.get_character_by_name("TestChar"), "id", "") or "TestChar")
    record.settle(SimpleNamespace(turn_id=turn.id, spoken_dialog_ids=("d-one",), provisional=False))

    assert (shown.text, shown.motion) == ("one", "nod")
    assert [(p.dialog_id, p.motion, p.sprite) for p in record.heard(character_id)] == [("d-one", "nod", "1")]
    # Line 2 was directed while line 1 was still being voiced: nothing heard yet to hand on.
    assert stage_cues.previous["two"] == ""
    assert voice.spoken == ["one"]
    assert mock_app_runtime.presentation_queue.empty()


def test_a_line_directed_after_a_heard_one_reads_it_as_the_previous_performance(mock_app_runtime) -> None:
    record = PerformanceRecord()
    heard: set[str] = set()
    handler, _voice = _performing(mock_app_runtime, record, heard)
    turn = mock_app_runtime.chat_turn_service.begin_turn()
    character_id = str(getattr(mock_app_runtime.config.get_character_by_name("TestChar"), "id", "") or "TestChar")

    handler.handle(_character_line(turn, "one"))
    heard.add("d-one")
    handler.handle(_character_line(turn, "two"))

    assert '"motion":"nod"' in handler.director.stage_cues.previous["two"]
    assert record.previous(character_id).dialog_id == "d-one"  # line 2 is not heard yet


def test_the_record_keeps_the_expression_that_was_shown_not_the_one_that_was_dropped(mock_app_runtime) -> None:
    record = PerformanceRecord()
    handler, _voice = _performing(mock_app_runtime, record, {"d-three"})
    turn = mock_app_runtime.chat_turn_service.begin_turn()
    character_id = str(getattr(mock_app_runtime.config.get_character_by_name("TestChar"), "id", "") or "TestChar")

    handler.handle(_character_line(turn, "three"))  # the director picks "9", a fixed recording

    shown = mock_app_runtime.presentation_queue.get_nowait()
    assert (shown.asset_id, shown.motion) == ("0", "tilt")
    performance = record.previous(character_id)
    assert (performance.sprite, performance.motion) == ("0", "tilt")
