"""A clip that fails is marked and reported once, and the rest of its line is still voiced."""

import dataclasses
from types import SimpleNamespace
from unittest.mock import MagicMock

from application.chat.dialog_media import (
    DefaultTtsGenerationStrategy,
    ResolvedSpriteAsset,
    TtsGenerationRequest,
)
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from sdk.messages import LLMDialogMessage


def _character():
    return SimpleNamespace(
        name="Alice",
        sprites=[],
        sovits_model_path="model.pth",
        gpt_model_path="model.ckpt",
        refer_audio_path="reference.wav",
        prompt_text="reference text",
        prompt_lang="ja",
        speech_speed=1.0,
        voice_references=[],
    )


def _request(tmp_path, *, text: str, max_length: int = 3):
    manager = MagicMock()
    counter = iter(range(1000))

    def generate(_text, **_kwargs):
        path = tmp_path / f"clip-{next(counter)}.wav"
        path.write_bytes(b"audio")
        return path.as_posix()

    manager.generate_tts.side_effect = generate
    manager.tts_adapter = None
    runtime = SimpleNamespace(
        tts_manager=manager,
        text_processor=SimpleNamespace(remove_parentheses=lambda value: value),
        config=SimpleNamespace(
            config=SimpleNamespace(
                api_config=SimpleNamespace(
                    tts_split_enabled=True,
                    tts_max_sentence_length=max_length,
                    tts_provider="gpt-sovits",
                    gpt_sovits_url="",
                )
            )
        ),
    )
    request = TtsGenerationRequest(
        runtime=runtime,
        character=_character(),
        character_name="Alice",
        message=LLMDialogMessage(name="Alice", text=text, asset_id="1"),
        sprite=ResolvedSpriteAsset(asset_id="1"),
    )
    return request, manager


def _spoken(manager) -> list[str]:
    return [entry.args[0] for entry in manager.generate_tts.call_args_list]


def _failing_request(tmp_path, *, text: str, fail_at: set[int]):
    request, manager = _request(tmp_path, text=text)
    counter = iter(range(1000))
    good = manager.generate_tts.side_effect

    def generate(value, **kwargs):
        return "" if next(counter) in fail_at else good(value, **kwargs)

    manager.generate_tts.side_effect = generate
    failures: list[bool] = []
    return dataclasses.replace(request, on_failed=lambda: failures.append(True)), manager, failures


def test_a_whole_line_that_fails_is_reported_once(tmp_path):
    request, _, failures = _failing_request(tmp_path, text="Hi", fail_at={0})

    assert list(DefaultTtsGenerationStrategy().generate(request)) == [""]
    assert failures == [True]


def test_a_split_line_that_fails_midway_is_reported_once_and_voiced_to_the_end(tmp_path):
    """Success, failure, success: the failed clip is marked and the line goes on."""
    request, manager, failures = _failing_request(tmp_path, text="Hi.Bye.Go.", fail_at={1})

    paths = list(DefaultTtsGenerationStrategy().generate(request))

    assert [bool(path) for path in paths] == [True, False, True]
    assert _spoken(manager) == ["Hi.", "Bye.", "Go."]
    assert failures == [True]


def test_every_failed_clip_is_marked_but_the_line_is_reported_once(tmp_path):
    request, manager, failures = _failing_request(tmp_path, text="A.B.C.D.", fail_at={0, 2})

    paths = list(DefaultTtsGenerationStrategy().generate(request))

    assert [bool(path) for path in paths] == [False, True, False, True]
    assert failures == [True]


def test_a_line_cancelled_after_its_first_clip_stops_without_a_failure(tmp_path):
    request, manager, failures = _failing_request(tmp_path, text="Hi.Bye.Go.", fail_at=set())
    stop = []
    request = dataclasses.replace(request, cancelled=lambda: bool(stop))
    clips = DefaultTtsGenerationStrategy().generate(request)

    assert next(clips)
    stop.append(True)

    assert list(clips) == []
    assert failures == []


def test_a_failed_middle_clip_reaches_the_stage_between_two_voiced_ones(mock_app_runtime, tmp_path):
    request, _, _ = _failing_request(tmp_path, text="Hi.Bye.Go.", fail_at={1})
    strategy = DefaultTtsGenerationStrategy()
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.side_effect = lambda handler_request: strategy.generate(
        dataclasses.replace(request, on_failed=handler_request.on_failed)
    )
    queued = []
    mock_app_runtime.presentation_queue = SimpleNamespace(put=queued.append)

    CharacterMediaHandler(MagicMock(), generation, resolver).handle(
        LLMDialogMessage(name="TestChar", text="Hi.Bye.Go.", asset_id="1"),
    )

    assert [(bool(item.audio_path), item.voice_failed, item.is_final_segment) for item in queued] == [
        (True, False, False), (False, True, False), (True, False, True),
    ]


def test_a_line_with_nothing_to_say_is_not_a_failure(tmp_path):
    request, manager, failures = _failing_request(tmp_path, text="   ", fail_at={0})

    list(DefaultTtsGenerationStrategy().generate(request))

    manager.generate_tts.assert_not_called()
    assert failures == []


def test_the_clip_left_without_audio_is_marked_failed(mock_app_runtime):
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()

    def generate(request):
        yield "first.wav"
        request.on_failed()
        yield ""

    generation.generate.side_effect = generate
    queued = []
    mock_app_runtime.presentation_queue = SimpleNamespace(put=queued.append)

    CharacterMediaHandler(MagicMock(), generation, resolver).handle(
        LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"),
    )

    assert [(item.audio_path, item.voice_failed) for item in queued] == [("first.wav", False), ("", True)]