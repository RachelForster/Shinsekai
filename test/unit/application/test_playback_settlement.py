"""Each turn settles once on what was really heard; downstream readers hear it once (H01, R03)."""

from __future__ import annotations

import json
import threading
from types import SimpleNamespace

import pytest

import ai.llm.formats  # noqa: F401 - registers the built-in dialog formats
from application.runtime.audio_playback_controller import VoicePlaybackController
from core.chat_history.identity import CHAT_TURN_ID, DialogIdentities
from core.chat_history.playback_marks import PLAYBACK_PENDING, SettledReply
from core.messaging.playback_ledger import ReplyLine
from core.messaging.formats.registry import parse_dialog_content
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import PresentationMessage, UserInputMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    LINE,
    Clock,
    _isolate_app_runtime,
    _presentation_worker,
    _run_llm_worker,
    _runtime,
)

pytestmark = pytest.mark.unit

HISTORY_TURN = "h1"
REPLY = json.dumps({"dialog": [
    {"character_name": "Alice", "sprite": "0", "speech": "One. Two."},
    {"character_name": "Alice", "sprite": "1", "speech": "Three."},
]})
FIRST, SECOND = (
    DialogIdentities(HISTORY_TURN).next(item.model_dump(by_alias=True)) for item in parse_dialog_content(REPLY)
)


class _History:
    def __init__(self, content: str = REPLY) -> None:
        self.content = content
        self.calls: list[tuple[str, str, bool]] = []

    def history_scope(self):
        return ("session", "main")

    def settle_pending_reply(self, history_turn_id, said, *, final=True):
        text = said(self.content, "json_v1")
        self.calls.append((history_turn_id, text, final))
        return SettledReply(turn_seq=7, said_content=text, message={})


class _Backend:
    """Plays each clip to the state scripted for its path; "stop" and "skip" act like the user."""

    def __init__(self, runtime) -> None:
        self.runtime = runtime
        self.states: dict[str, str] = {}

    def start(self, request, signal) -> None:
        state = self.states.get(request.audio_path, "finished")
        if state == "stop":
            self.runtime.chat_turn_service.interrupt()
            self.runtime.ui_playback.playback_controller.interrupt()
        elif state == "skip":
            self.runtime.playback.skip_requested()
            self.runtime.ui_playback.playback_controller.interrupt()
        else:
            signal(request.playback_id, state)

    def stop(self, request) -> None:
        pass


def _stage(clock: Clock | None = None):
    runtime = _runtime(clock or Clock(0.0))
    history = _History()
    runtime.playback.bind(runtime.chat_turn_service, history)
    backend = _Backend(runtime)
    controller = VoicePlaybackController(backend, interrupt_event=threading.Event())
    controller.observer = runtime.playback
    runtime.ui_playback.playback_controller = controller

    def dispatch(out):
        if out.audio_path:
            controller.play_and_wait(character_name=out.name, audio_path=out.audio_path)

    worker = _presentation_worker(runtime, [])
    worker.ui_out_dispatcher = SimpleNamespace(dispatch=dispatch)
    published = []
    runtime.playback.subscribe(published.append)
    return runtime, history, backend, worker, published


def _segment(turn, dialog_id, index, path, *, final=True, failed=False):
    return PresentationMessage(
        audio_path=path, name="Alice", text="", asset_id="0", dialog_id=dialog_id, turn_id=turn.id,
        segment_index=index, is_final_segment=final, voice_failed=failed,
    )


def _present(runtime, worker, *outputs) -> None:
    controller = runtime.ui_playback.playback_controller
    for out in outputs:
        controller.prepare_next()
        if worker._may_present(runtime.chat_turn_service.current_turn(), out):
            worker._dispatch_settled(out)


def _open(runtime, **kwargs):
    turn = runtime.chat_turn_service.begin_turn(**kwargs)
    runtime.playback.open_turn(turn.id, HISTORY_TURN)
    for path, text in (("a.wav", "One."), ("b.wav", "Two."), ("c.wav", "Three.")):
        runtime.playback.note_clip(path, text)
    return turn


def _said(history) -> list[str]:
    return [item.text for item in parse_dialog_content(history.calls[-1][1])]


def _complete(runtime, worker, turn) -> None:
    runtime.chat_turn_service.mark_generation_complete(turn)
    assert worker._finish_turn_if_drained(turn)


def test_a_completed_turn_keeps_its_reply_and_is_published_once():
    runtime, history, _backend, worker, published = _stage()
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False), _segment(turn, FIRST, 1, "b.wav"),
             _segment(turn, SECOND, 0, "c.wav"))
    _complete(runtime, worker, turn)

    assert history.calls == [(HISTORY_TURN, REPLY, True)]
    [result] = published
    assert (result.outcome, result.origin, result.said_content, result.reply_turn_seq) == ("completed", "chat", REPLY, 7)
    assert result.spoken_dialog_ids == result.complete_dialog_ids == (FIRST, SECOND)
    assert runtime.playback.settlement(turn.id) is result

    attempt = result.segments[0].attempts[0][0]
    runtime.playback.playback_ended(attempt, "interrupted")  # a late receipt changes nothing
    assert len(published) == 1 and runtime.playback.settlement(turn.id) is result


def test_interrupted_after_generation_keeps_only_the_heard_segments():
    runtime, history, backend, worker, published = _stage()
    backend.states["b.wav"] = "stop"
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False), _segment(turn, FIRST, 1, "b.wav"),
             _segment(turn, SECOND, 0, "c.wav"))
    assert runtime.chat_turn_service.turn_outcome(turn.id).value == "interrupted"
    assert published == []  # generation is not done yet

    runtime.playback.generation_done(turn.id)

    assert _said(history) == ["One.…"]
    assert published[0].spoken_dialog_ids == (FIRST,) and published[0].complete_dialog_ids == ()


def test_success_fail_success_keeps_the_later_finished_segment():
    runtime, history, _backend, worker, _published = _stage()
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False),
             _segment(turn, FIRST, 1, "", final=False, failed=True), _segment(turn, FIRST, 2, "c.wav"),
             _segment(turn, SECOND, 0, ""))
    _complete(runtime, worker, turn)

    assert _said(history) == ["One.…Three.", "Three."]


def test_a_skipped_voice_counts_as_read():
    runtime, history, backend, worker, _published = _stage()
    backend.states["c.wav"] = "skip"
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False), _segment(turn, FIRST, 1, "b.wav"),
             _segment(turn, SECOND, 0, "c.wav"))
    _complete(runtime, worker, turn)

    assert history.calls[-1][1] == REPLY


def test_a_first_output_rejected_as_expired_leaves_nothing_said():
    clock = Clock(0.0)
    runtime, history, _backend, worker, published = _stage(clock)
    turn = _open(runtime, source=PERCEPTION_SOURCE, expires_at=20.0)
    clock.now = 25.0

    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav"))
    runtime.playback.generation_done(turn.id)

    assert history.calls == [(HISTORY_TURN, "", True)]
    assert published[0].outcome == "expired" and published[0].spoken_dialog_ids == ()


def test_a_superseded_turn_is_snapshotted_then_settled_when_the_stage_moves_on():
    runtime, history, _backend, worker, published = _stage()
    old = _open(runtime)
    _present(runtime, worker, _segment(old, FIRST, 0, "a.wav", final=False), _segment(old, FIRST, 1, "b.wav"))
    runtime.chat_turn_service.mark_generation_complete(old)
    new = runtime.chat_turn_service.begin_turn()

    assert history.calls[-1][2] is False and _said(history) == ["One. Two."]
    _present(runtime, worker, _segment(old, SECOND, 0, "c.wav"))
    assert [r.provisional for r in published] == [True]
    _present(runtime, worker, PresentationMessage(audio_path="", name="Alice", text="hi", asset_id="0",
                                                  dialog_id="n1", turn_id=new.id, segment_index=0))

    assert [r.provisional for r in published] == [True, False]
    assert history.calls[-1] == (HISTORY_TURN, REPLY, True)


def test_a_turn_the_llm_worker_did_not_open_settles_without_a_reply():
    runtime, history, _backend, worker, published = _stage()
    turn = runtime.chat_turn_service.begin_turn()
    _present(runtime, worker, _segment(turn, "novel-line", 0, ""))
    _complete(runtime, worker, turn)

    assert history.calls == []
    assert (published[0].origin, published[0].said_content, published[0].spoken_dialog_ids) == (
        "external", None, ("novel-line",),
    )


def test_a_closed_session_settles_its_open_turn():
    runtime, history, _backend, worker, published = _stage()
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False))
    runtime.chat_turn_service.mark_generation_complete(turn)

    runtime.chat_turn_service.close()

    assert published[0].outcome == "closed" and _said(history) == ["One.…"]


def test_the_llm_worker_marks_its_reply_pending_only_when_a_stage_is_bound():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    _run_llm_worker(runtime, UserInputMessage(text="hello"))
    assert "assistant_metadata" not in runtime.llm_manager.chat.call_args.kwargs

    runtime.playback.bind(runtime.chat_turn_service, _History())
    _run_llm_worker(runtime, UserInputMessage(text="again"))
    kwargs = runtime.llm_manager.chat.call_args.kwargs
    assert kwargs["assistant_metadata"] == {CHAT_TURN_ID: kwargs["history_turn_id"], PLAYBACK_PENDING: True}


def test_an_interrupted_reply_names_its_last_heard_line_and_what_was_not_said():
    runtime, _history, backend, worker, published = _stage()
    backend.states["b.wav"] = "stop"
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False), _segment(turn, FIRST, 1, "b.wav"))
    runtime.playback.generation_done(turn.id)

    [result] = published
    assert result.said_tail == ReplyLine("Alice", "One.…")
    assert result.unsaid_lines == (ReplyLine("Alice", "One. Two."), ReplyLine("Alice", "Three."))


def test_a_snapshot_names_what_it_reads_as_unheard_and_a_reply_heard_in_the_end_names_nothing():
    runtime, history, _backend, worker, published = _stage()
    old = _open(runtime)
    _present(runtime, worker, _segment(old, FIRST, 0, "a.wav", final=False))
    runtime.chat_turn_service.mark_generation_complete(old)
    runtime.chat_turn_service.begin_turn()  # supersedes: a provisional snapshot of what was heard so far
    snapshot = published[-1]
    assert snapshot.provisional and _said(history) == ["One.…"]
    assert snapshot.said_tail == ReplyLine("Alice", "One.…")
    assert snapshot.unsaid_lines == (ReplyLine("Alice", "One. Two."), ReplyLine("Alice", "Three."))

    _present(runtime, worker, _segment(old, FIRST, 1, "b.wav"), _segment(old, SECOND, 0, "c.wav"))
    runtime.playback.presentation_idle()

    assert [r.provisional for r in published] == [True, False]
    assert published[-1].said_tail is None and published[-1].unsaid_lines == ()


def test_a_reply_compaction_folded_while_pending_is_published_as_folded():
    runtime, history, _backend, worker, published = _stage()
    history.settle_pending_reply = lambda turn_id, said, *, final=True: SettledReply(
        turn_seq=7, said_content=said(REPLY, "json_v1"), message={}, folded=True,
    )
    turn = _open(runtime)
    _present(runtime, worker, _segment(turn, FIRST, 0, "a.wav", final=False), _segment(turn, FIRST, 1, "b.wav"),
             _segment(turn, SECOND, 0, "c.wav"))
    _complete(runtime, worker, turn)

    assert published[0].reply_folded and published[0].said_content == REPLY
