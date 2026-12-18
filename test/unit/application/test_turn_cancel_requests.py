"""Work that prepares a turn's output stops sending once the turn is cancelled.

Speech synthesis reads the cancel token the media worker opens around each dialog item
(``DialogMediaWorker._dispatch_with_cancel``): nothing new is sent after the cancel and what comes
back late is dropped.
"""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from application.chat.dialog_media import DefaultTtsGenerationStrategy, ResolvedSpriteAsset, TtsGenerationRequest
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.runtime.turn_cancel import CancelToken, cancel_scope
from application.runtime.workers import DialogMediaWorker
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


class _BlockingVoice:
    """Speech synthesis whose first segment waits until released."""

    def __init__(self, tmp_path) -> None:
        self.tmp_path = tmp_path
        self.spoken: list[str] = []
        self.started = threading.Event()
        self.release = threading.Event()
        self.tts_adapter = None

    def switch_model(self, _payload: Any) -> None:
        pass

    def generate_tts(self, text: str, **_kwargs: Any) -> str:
        self.spoken.append(text)
        if len(self.spoken) == 1:
            self.started.set()
            assert self.release.wait(5)
        path = self.tmp_path / f"clip-{len(self.spoken)}.wav"
        path.write_bytes(b"audio")
        return path.as_posix()


def _voice_request(voice: _BlockingVoice, text: str = "Hi.Bye.See you.") -> TtsGenerationRequest:
    runtime = SimpleNamespace(
        tts_manager=voice,
        text_processor=SimpleNamespace(remove_parentheses=lambda value: value),
        config=SimpleNamespace(
            config=SimpleNamespace(
                api_config=SimpleNamespace(
                    tts_split_enabled=True, tts_max_sentence_length=3, tts_provider="gpt-sovits", gpt_sovits_url=""
                )
            )
        ),
    )
    character = SimpleNamespace(
        name="Alice",
        sprites=[],
        sovits_model_path="m.pth",
        gpt_model_path="m.ckpt",
        refer_audio_path="ref.wav",
        prompt_text="ref",
        prompt_lang="ja",
        speech_speed=1.0,
        voice_references=[],
    )
    return TtsGenerationRequest(
        runtime=runtime,
        character=character,
        character_name="Alice",
        message=LLMDialogMessage(name="Alice", text=text, asset_id="1"),
        sprite=ResolvedSpriteAsset(asset_id="1"),
    )


class _SpeakHandler:
    """The media stage's voice step alone, as the dispatcher runs it for one dialog item."""

    def __init__(self, voice: _BlockingVoice) -> None:
        self.voice = voice
        self.paths: list[str] = []
        self.done = threading.Event()

    def init(self) -> None:
        pass

    def can_handle(self, _msg: Any) -> bool:
        return True

    def pre_process(self, _msg: Any) -> None:
        pass

    post_process = pre_process

    def handle(self, _msg: Any) -> None:
        try:
            self.paths.extend(DefaultTtsGenerationStrategy().generate(_voice_request(self.voice)))
        finally:
            self.done.set()


def test_an_interrupt_stops_speech_synthesis_of_the_item_being_prepared(mock_app_runtime, tmp_path):
    voice = _BlockingVoice(tmp_path)
    handler = _SpeakHandler(voice)
    worker = DialogMediaWorker(mock_app_runtime.dialog_queue, mock_app_runtime.presentation_queue)
    worker.dialog_media_dispatcher = DialogMediaDispatcher([handler])
    service = mock_app_runtime.chat_turn_service
    turn = service.begin_turn()
    waiter = threading.Thread(
        target=lambda: worker._dispatch_with_cancel(LLMDialogMessage(name="Alice", text="x", turn_id=turn.id), turn),
        daemon=True,
    )
    waiter.start()
    assert voice.started.wait(5)

    service.interrupt()
    waiter.join(5)
    voice.release.set()
    assert handler.done.wait(5)

    assert voice.spoken == ["Hi."]  # the later segments were never sent
    assert handler.paths == []  # the segment that came back after the cancel is dropped


def test_the_line_handler_hands_its_turns_cancellation_to_speech_synthesis(mock_app_runtime):
    cancelled = threading.Event()
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.return_value = ["first.wav"]

    with cancel_scope(CancelToken(cancelled)):
        CharacterMediaHandler(MagicMock(), generation, resolver).handle(
            LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"),
        )

    request = generation.generate.call_args.args[0]
    assert request.cancelled() is False
    cancelled.set()
    assert request.cancelled() is True
