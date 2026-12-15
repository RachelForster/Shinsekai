"""Work that prepares a turn's output stops sending once the turn is cancelled (R01).

The director's requests and speech synthesis read the cancel token the media worker opens around
each dialog item (``DialogMediaWorker._dispatch_with_cancel``): nothing new is sent after the cancel
and what comes back late is dropped. A task never has more than its limit of requests in flight.
"""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, call

import pytest

from application.chat.dialog_media import DefaultTtsGenerationStrategy, ResolvedSpriteAsset, TtsGenerationRequest
from application.chat.dialog_media.director_requests import (
    ANSWERED,
    BUSY,
    CANCELLED,
    DirectorRequests,
)
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.runtime.turn_cancel import CancelToken, cancel_scope
from application.runtime.workers import DialogMediaWorker
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


class _BlockingLlm:
    """Each request waits until released; ``cancel`` is what giving up calls."""

    def __init__(self) -> None:
        self.requests = 0
        self.started = threading.Event()
        self.release = threading.Event()
        self.cancelled = 0

    def chat(self, _messages: Any, stream: bool = False, **_kwargs: Any) -> str:
        self.requests += 1
        self.started.set()
        assert self.release.wait(5)
        return '{"motion": "nod"}'

    def cancel(self) -> None:
        self.cancelled += 1


def _requests(llm: Any, **kwargs: Any) -> DirectorRequests:
    kwargs.setdefault("timeout", 5.0)
    return DirectorRequests(
        name="stage_cues", feature="stage_cues", call_event="stage_cues.call", adapter_factory=lambda _c: llm, **kwargs
    )


def _prompts() -> tuple[str, str]:
    return "system", "user"


def _ask_in_thread(requests: DirectorRequests, **kwargs: Any) -> tuple[threading.Thread, list]:
    answers: list = []
    thread = threading.Thread(target=lambda: answers.append(requests.ask(None, _prompts, **kwargs)), daemon=True)
    thread.start()
    return thread, answers


def test_a_cancelled_item_sends_no_director_request(monkeypatch):
    monkeypatch.setattr(
        "application.chat.dialog_media.director_requests.resolve_feature_llm_factory_kwargs", lambda *_: {}
    )
    llm = _BlockingLlm()
    cancelled = threading.Event()
    cancelled.set()

    answer = _requests(llm).ask(None, _prompts, cancel=CancelToken(cancelled))

    assert answer.outcome == CANCELLED and not answer.timed and llm.requests == 0


def test_cancelling_while_the_answer_is_awaited_gives_up_and_drops_the_late_answer(monkeypatch):
    monkeypatch.setattr(
        "application.chat.dialog_media.director_requests.resolve_feature_llm_factory_kwargs", lambda *_: {}
    )
    llm = _BlockingLlm()
    cancelled = threading.Event()
    thread, answers = _ask_in_thread(_requests(llm, timeout=30.0), cancel=CancelToken(cancelled))
    assert llm.started.wait(5)

    cancelled.set()
    thread.join(5)  # well before the 30 s timeout
    llm.release.set()

    assert not thread.is_alive()
    assert answers[0].outcome == CANCELLED and answers[0].text == "" and llm.cancelled == 1


def test_a_task_never_has_more_than_its_limit_in_flight(monkeypatch):
    monkeypatch.setattr(
        "application.chat.dialog_media.director_requests.resolve_feature_llm_factory_kwargs", lambda *_: {}
    )
    llm = _BlockingLlm()
    requests = _requests(llm, timeout=0.05, max_in_flight=1)

    first = requests.ask(None, _prompts)  # times out; its request still runs
    second = requests.ask(None, _prompts)
    llm.release.set()
    for _ in range(100):
        if requests._in_flight.acquire(timeout=0.05):  # the first request's thread is done
            requests._in_flight.release()
            break
    third = requests.ask(None, _prompts)

    assert (first.outcome, second.outcome, third.outcome) == ("timeout", BUSY, ANSWERED)
    assert llm.requests == 2 and not second.sent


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


def test_no_prefetch_is_posted_for_clips_made_after_the_cancel(mock_app_runtime):
    cancelled = threading.Event()
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")

    def clips(_request):
        yield "first.wav"
        yield "second.wav"
        cancelled.set()
        yield "third.wav"

    generation = MagicMock()
    generation.generate.side_effect = clips

    with cancel_scope(CancelToken(cancelled)):
        CharacterMediaHandler(MagicMock(), generation, resolver).handle(
            LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"),
        )

    assert mock_app_runtime.ui_update_manager.post_tts_prefetch.call_args_list == [call("second.wav")]
    assert generation.generate.call_args.args[0].cancelled() is True
