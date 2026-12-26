"""A dialog item splits into the step prepared ahead and the step that voices and shows it."""

from __future__ import annotations

import threading
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.dialog_media import ResolvedSpriteAsset
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.runtime.turn_cancel import CancelToken, cancel_scope
from sdk.handlers import MessageHandler
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


class _Director:
    def __init__(self) -> None:
        self.lines: list[str] = []

    def direct(self, _runtime, message, **_kwargs):
        self.lines.append(message.text)
        return message.model_copy(update={"motion": "nod"})


def _handler(spoken: list[str], seen_cancel: list[bool]) -> CharacterMediaHandler:
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="1")

    def generate(request):
        spoken.append(request.message.text)
        seen_cancel.append(request.cancelled())
        yield "voice.wav"

    return CharacterMediaHandler(
        MagicMock(),
        SimpleNamespace(generate=generate),
        resolver,
        director=_Director(),
    )


def test_a_character_line_is_directed_when_prepared_and_voiced_when_run(mock_app_runtime):
    mock_app_runtime.tts_manager = MagicMock()
    spoken: list[str] = []
    handler = _handler(spoken, [])
    dispatcher = DialogMediaDispatcher([handler])

    prepared = dispatcher.prepare(LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"))

    assert handler.director.lines == ["Hello"] and spoken == []
    assert mock_app_runtime.presentation_queue.empty()
    mock_app_runtime.ui_update_manager.post_busy_bar.assert_called_once()
    mock_app_runtime.ui_update_manager.hide_busy_bar.assert_not_called()

    prepared.run()

    assert spoken == ["Hello"]
    output = mock_app_runtime.presentation_queue.get_nowait()
    assert (output.text, output.motion, output.audio_path) == ("Hello", "nod", "voice.wav")
    mock_app_runtime.ui_update_manager.hide_busy_bar.assert_called_once()


def test_the_voice_step_reads_the_cancel_token_of_the_scope_it_runs_in(mock_app_runtime):
    seen_cancel: list[bool] = []
    prepared = DialogMediaDispatcher([_handler([], seen_cancel)]).prepare(
        LLMDialogMessage(name="TestChar", text="Hello", asset_id="1")
    )
    cancelled = threading.Event()
    cancelled.set()

    with cancel_scope(CancelToken(cancelled)):
        prepared.run()

    assert seen_cancel == [True]


def test_a_discarded_line_is_never_voiced_and_its_busy_indicator_goes_once(mock_app_runtime):
    mock_app_runtime.tts_manager = MagicMock()
    spoken: list[str] = []
    prepared = DialogMediaDispatcher([_handler(spoken, [])]).prepare(
        LLMDialogMessage(name="TestChar", text="Hello", asset_id="1")
    )

    prepared.discard()
    prepared.discard()

    assert spoken == [] and mock_app_runtime.presentation_queue.empty()
    mock_app_runtime.ui_update_manager.hide_busy_bar.assert_called_once()


class _Plain(MessageHandler):
    def __init__(self) -> None:
        self.calls: list[str] = []

    def can_handle(self, _msg) -> bool:
        return True

    def pre_process(self, _msg) -> None:
        self.calls.append("pre")

    def handle(self, _msg) -> None:
        self.calls.append("handle")

    def post_process(self, _msg) -> None:
        self.calls.append("post")


def test_a_handler_without_a_prepare_step_runs_whole_when_the_item_runs():
    handler = _Plain()

    prepared = DialogMediaDispatcher([handler]).prepare(LLMDialogMessage(name="bgm", text=""))

    assert handler.calls == []
    prepared.run()
    assert handler.calls == ["pre", "handle", "post"]


def test_a_subclass_with_its_own_handle_is_not_split(mock_app_runtime):
    calls: list[str] = []

    class Custom(CharacterMediaHandler):
        def handle(self, msg):
            calls.append(msg.text)

    prepared = DialogMediaDispatcher([Custom()]).prepare(LLMDialogMessage(name="TestChar", text="Hi", asset_id="1"))

    assert calls == []
    prepared.run()
    assert calls == ["Hi"]


def test_an_unbound_npc_line_is_shown_while_it_is_prepared(mock_app_runtime):
    casting = SimpleNamespace(resolve=lambda _name, cc=None: None)
    handler = CharacterMediaHandler(casting_map_provider=lambda: casting)

    prepared = DialogMediaDispatcher([handler]).prepare(LLMDialogMessage(name="Guard", text="Halt!", asset_id="-1"))

    assert mock_app_runtime.presentation_queue.get_nowait().text == "Halt!"
    prepared.run()  # nothing left to do
    assert mock_app_runtime.presentation_queue.empty()
