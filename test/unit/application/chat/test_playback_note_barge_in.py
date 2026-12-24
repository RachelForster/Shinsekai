"""The user cuts in with a new message while the reply still plays: the note follows what the next request reads."""

from __future__ import annotations

import json

import pytest

from ai.llm.template.session.playback import PLAYBACK_CONTEXT_MARKER
from core.chat_history.identity import DialogIdentities
from core.messaging.formats.registry import parse_dialog_content
from test.unit.application.chat.test_playback_note import REPLY, _dialog, _Session
from test.unit.application.test_playback_settlement import _present, _segment
from test.unit.application.test_turn_schedule_workers import _isolate_app_runtime  # noqa: F401 - autouse

pytestmark = pytest.mark.unit

ONE_TWO, THREE = {"speaker": "Alice", "text": "One. Two."}, {"speaker": "Alice", "text": "Three."}
SECOND_REPLY = _dialog("Four.", "Five.")


def _ids(history_turn_id: str, content: str = REPLY) -> list[str]:
    identities = DialogIdentities(history_turn_id)
    return [identities.next(item.model_dump(by_alias=True)) for item in parse_dialog_content(content)]


def _speak(session: _Session, text: str, history_turn_id: str):
    """A chat turn whose reply is written (generation done) and not yet played."""
    handle = session.turn(text, history_turn_id)
    session.runtime.chat_turn_service.mark_generation_complete(handle)
    return handle


def _sent(session: _Session, request: int) -> list[dict]:
    return session.adapter.call_history[request]["messages"]


def _notes(messages: list[dict]) -> list[dict]:
    return [
        json.loads(str(m["content"]).splitlines()[-1]) for m in messages
        if str(m.get("content") or "").startswith(PLAYBACK_CONTEXT_MARKER)
    ]


def _heard(messages: list[dict]) -> list[str]:
    """The reply lines the request reads (its assistant messages)."""
    return [
        item.text for m in messages if m.get("role") == "assistant"
        for item in parse_dialog_content(str(m.get("content") or ""))
    ]


def _never_unheard_what_is_read_as_heard(messages: list[dict]) -> None:
    heard = set(_heard(messages))
    for note in _notes(messages):
        assert not heard & {line["text"] for line in note["unsaid"]}


def _cut_in_while_two_plays(session: _Session, first):
    """"One." was heard and "Two." is playing (the second segment of the first line)."""
    one, _three = _ids("h1")
    _present(session.runtime, session.worker, _segment(first, one, 0, "a.wav", final=False))
    playing = _segment(first, one, 1, "b.wav")
    session.runtime.playback.presenting(playing)
    return playing


def test_a_barge_in_mid_line_notes_the_line_still_playing_as_unheard():
    session = _Session(REPLY, _dialog("I was going to say: Two."), _dialog("Sure."))
    first = _speak(session, "hello", "h1")
    playing = _cut_in_while_two_plays(session, first)

    second = _speak(session, "wait, what?", "h2")

    assert _notes(_sent(session, 1)) == [{"said_tail": {"speaker": "Alice", "text": "One.…"}, "unsaid": [ONE_TWO, THREE]}]
    assert _heard(_sent(session, 1)) == ["One.…"]
    _never_unheard_what_is_read_as_heard(_sent(session, 1))

    session.runtime.playback.presented(playing, interrupted=True)  # the voice was cut
    session.play_through(second, "h2", _dialog("I was going to say: Two."))  # turn 1 settles, then turn 2
    assert not session.runtime.playback.settlement(first.id).provisional
    session.turn("ok", "h3")
    assert _notes(_sent(session, 2)) == []


def test_a_barge_in_between_lines_notes_only_the_lines_not_yet_played():
    session = _Session(REPLY, _dialog("Sure."))
    first = _speak(session, "hello", "h1")
    one, _three = _ids("h1")
    _present(session.runtime, session.worker, _segment(first, one, 0, "a.wav", final=False),
             _segment(first, one, 1, "b.wav"))

    session.turn("hm?", "h2")

    assert _notes(_sent(session, 1)) == [{"said_tail": ONE_TWO, "unsaid": [THREE]}]
    assert _heard(_sent(session, 1)) == ["One. Two."]
    _never_unheard_what_is_read_as_heard(_sent(session, 1))


def test_a_second_barge_in_notes_only_the_reply_it_cut_off():
    session = _Session(REPLY, SECOND_REPLY, _dialog("Sure."))
    first = _speak(session, "hello", "h1")
    playing = _cut_in_while_two_plays(session, first)
    second = _speak(session, "wait", "h2")
    assert len(_notes(_sent(session, 1))) == 1

    session.runtime.playback.presented(playing, interrupted=True)
    four, five = _ids("h2", SECOND_REPLY)
    _present(session.runtime, session.worker, _segment(second, four, 0, ""))  # "Four." is shown
    assert not session.runtime.playback.settlement(first.id).provisional  # the stage moved on: turn 1 settled
    session.runtime.playback.presenting(_segment(second, five, 0, "e.wav"))  # "Five." is playing

    session.turn("hold on", "h3")

    assert _notes(_sent(session, 2)) == [
        {"said_tail": {"speaker": "Alice", "text": "Four."}, "unsaid": [{"speaker": "Alice", "text": "Five."}]},
    ]
    assert _heard(_sent(session, 2)) == ["One.…", "Four."]
    _never_unheard_what_is_read_as_heard(_sent(session, 2))


@pytest.mark.parametrize("three_plays", [False, True], ids=["three-dropped", "three-played"])
def test_a_final_settlement_after_the_new_turn_began_changes_only_requests_not_yet_sent(three_plays):
    session = _Session(REPLY, _dialog("Go on."))
    first = _speak(session, "hello", "h1")
    playing = _cut_in_while_two_plays(session, first)
    session.runtime.playback.playback_requested("pb-two")
    session.turn("wait", "h2")
    sent = json.dumps(_sent(session, 1))
    assert _notes(_sent(session, 1)) == [{"said_tail": {"speaker": "Alice", "text": "One.…"}, "unsaid": [ONE_TWO, THREE]}]

    # The reply keeps playing after the new message went out: "Two." ends, then maybe "Three.".
    session.runtime.playback.playback_ended("pb-two", "finished")
    session.runtime.playback.presented(playing, interrupted=False)
    if three_plays:
        _present(session.runtime, session.worker, _segment(first, _ids("h1")[1], 0, "c.wav"))
    session.runtime.playback.presentation_idle()
    assert not session.runtime.playback.settlement(first.id).provisional

    assert json.dumps(_sent(session, 1)) == sent  # a request already sent is left as it was
    later = session.manager._before_chat_context(stream=False, tools_defs=None, generation_kwargs={}).messages
    if three_plays:
        assert _notes(later) == [] and _heard(later) == ["One. Two.", "Three."]
    else:
        assert _notes(later) == [{"said_tail": ONE_TWO, "unsaid": [THREE]}] and _heard(later) == ["One. Two."]
    _never_unheard_what_is_read_as_heard(later)


def test_a_barge_in_after_the_whole_reply_was_heard_leaves_no_note():
    session = _Session(REPLY, _dialog("Next."))
    first = _speak(session, "hello", "h1")
    one, three = _ids("h1")
    _present(session.runtime, session.worker, _segment(first, one, 0, "a.wav", final=False),
             _segment(first, one, 1, "b.wav"), _segment(first, three, 0, "c.wav"))

    session.turn("and?", "h2")  # the turn was still open: it is superseded, every line already heard

    assert _notes(_sent(session, 1)) == []


def test_a_barge_in_on_a_novel_theater_beat_leaves_no_note():
    session = _Session(_dialog("Next."))
    beat = session.runtime.chat_turn_service.begin_turn()  # opened by the theater, not the LLM worker
    session.runtime.playback.presenting(_segment(beat, "novel-line", 0, "b.wav"))

    session.turn("and?", "h2")

    assert _notes(_sent(session, 0)) == []
