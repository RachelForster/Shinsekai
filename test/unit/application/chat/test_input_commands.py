"""What a window opened after the message still finds on the stage."""

from types import SimpleNamespace

import pytest

from application.chat.host.commands import ChatCommandRouter, InputCommands
from test.unit.application.chat.runtime_process_fakes import RecordingStream

STARTER = {
    "options": ["Start"],
    "isSystemDialog": True,
    "systemMessageText": "Welcome",
}


def _snapshot_after(command, payload="Hello", *, batch=False, **before):
    stream = RecordingStream()
    stream.snapshot.update(STARTER, **before)
    router = ChatCommandRouter(lambda _state, status, *_args, **_kwargs: {"status": status})
    handler = InputCommands(
        turn_options=lambda _state: {"batchEnabled": batch}, user_name=lambda _state: "Player"
    ).message
    router.register(command, handler)
    router.handle(
        SimpleNamespace(chat_session={"sessionId": "session-1"}, chat_stream=stream),
        {"type": command, "payload": payload},
    )
    assert len(stream.commands) == 1
    return stream.snapshot


def test_a_first_sentence_takes_the_welcome_and_its_button_away():
    after = _snapshot_after("send-message")

    assert (after["options"], after["isSystemDialog"], after["systemMessageText"]) == ([], False, "")
    assert (after["characterName"], after["status"]) == ("Player", "generating")


def test_a_sentence_waiting_for_more_input_only_takes_the_button_away():
    after = _snapshot_after("send-message", batch=True)

    assert after["options"] == []
    assert (after["isSystemDialog"], after["systemMessageText"]) == (True, "Welcome")


@pytest.mark.parametrize("batch", [False, True])
def test_the_choices_of_a_story_outlive_a_sentence(batch):
    after = _snapshot_after("send-message", batch=batch, story={"nodeId": "crossroads"})

    assert {key: after[key] for key in STARTER} == STARTER


def test_a_picked_option_is_left_to_the_chat():
    assert _snapshot_after("submit-option", "Start")["options"] == ["Start"]
