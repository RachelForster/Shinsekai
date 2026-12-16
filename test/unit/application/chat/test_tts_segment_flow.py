"""A cloud voice reads whole lines; the stage gets later clips of a split line ahead of their turn."""

import dataclasses
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, call, patch

from application.chat.dialog_media import (
    DefaultTtsGenerationStrategy,
    ResolvedSpriteAsset,
    TtsGenerationRequest,
)
from application.chat.dialog_media.tts_generation import API_TTS_MAX_CHARS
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


def _request(tmp_path, *, provider: str, text: str, max_length: int = 3):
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
                    tts_provider=provider,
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


def test_cloud_voice_reads_a_split_enabled_line_in_one_request(tmp_path):
    request, manager = _request(tmp_path, provider="doubao-tts", text="Hi.Bye.See you.")

    paths = list(DefaultTtsGenerationStrategy().generate(request))

    assert _spoken(manager) == ["Hi.Bye.See you."]
    assert len(paths) == 1


def test_cloud_voice_still_splits_a_line_too_long_for_one_request(tmp_path):
    sentence = "This sentence is here to make the line long. "
    text = sentence * (API_TTS_MAX_CHARS // len(sentence) + 3)
    request, manager = _request(tmp_path, provider="doubao-tts", text=text)

    list(DefaultTtsGenerationStrategy().generate(request))

    pieces = _spoken(manager)
    assert len(pieces) > 1
    assert all(len(piece) <= API_TTS_MAX_CHARS for piece in pieces)
    assert "".join(pieces).replace(" ", "") == text.replace(" ", "")


def test_local_voice_keeps_the_configured_split(tmp_path):
    request, manager = _request(tmp_path, provider="gpt-sovits", text="Hi.Bye.")

    list(DefaultTtsGenerationStrategy().generate(request))

    assert _spoken(manager) == ["Hi.", "Bye."]


def test_later_clips_of_a_line_are_announced_for_download_as_soon_as_they_exist(mock_app_runtime):
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.return_value = ["first.wav", "second.wav", "", "fourth.wav"]
    ui = mock_app_runtime.ui_update_manager

    CharacterMediaHandler(MagicMock(), generation, resolver).handle(
        LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"),
    )

    # The first clip plays right away; an empty clip has nothing to download.
    assert ui.post_tts_prefetch.call_args_list == [call("second.wav"), call("fourth.wav")]


def test_a_single_clip_line_announces_nothing(mock_app_runtime):
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.return_value = ["only.wav"]

    CharacterMediaHandler(MagicMock(), generation, resolver).handle(
        LLMDialogMessage(name="TestChar", text="Hello", asset_id="1"),
    )

    mock_app_runtime.ui_update_manager.post_tts_prefetch.assert_not_called()


def test_stage_gets_a_prefetch_event_with_the_clip_media_url() -> None:
    from application.chat.presentation.updates import HeadlessUIUpdateManager, StreamingUIUpdateManager

    events: list[dict] = []
    sink = SimpleNamespace(emit=lambda payload: events.append(dict(payload)))
    urls = SimpleNamespace(media_url=lambda raw: f"media://{raw}", avatar_url=lambda *_: "")
    presenter = StreamingUIUpdateManager(sink, resource_urls=urls)

    presenter.post_tts_prefetch("voice.wav")
    presenter.post_tts_prefetch("")

    assert events == [{"type": "tts.prefetch", "url": "media://voice.wav"}]
    HeadlessUIUpdateManager().post_tts_prefetch("voice.wav")


def test_prefetched_clip_path_is_approved_for_the_media_route() -> None:
    from frontend_bridge_core.chat_stream_ownership import extract_event_media_path

    event = {"type": "tts.prefetch", "url": "/api/media?path=cache/voice.wav"}

    assert extract_event_media_path(event) == "cache/voice.wav"


def test_cloud_voice_cuts_a_long_line_that_has_no_full_stop(tmp_path):
    text = "风" * 290 + "，" + "雨" * 120
    request, manager = _request(tmp_path, provider="doubao-tts", text=text)

    list(DefaultTtsGenerationStrategy().generate(request))

    pieces = _spoken(manager)
    assert [len(piece) for piece in pieces] == [291, 120]
    assert "".join(pieces) == text


def test_cloud_cut_never_splits_an_inline_tag():
    from application.chat.dialog_media.tts_generation import _wrap_to_limit

    text = "风" * 296 + "[laugh]" + "雨" * 50

    pieces = _wrap_to_limit(text, 300)

    assert pieces == ["风" * 296, "[laugh]" + "雨" * 50]


def _failing_request(tmp_path, *, provider: str, text: str, fail_at: set[int]):
    request, manager = _request(tmp_path, provider=provider, text=text)
    counter = iter(range(1000))
    good = manager.generate_tts.side_effect

    def generate(value, **kwargs):
        return "" if next(counter) in fail_at else good(value, **kwargs)

    manager.generate_tts.side_effect = generate
    failures: list[bool] = []
    return dataclasses.replace(request, on_failed=lambda: failures.append(True)), manager, failures


def test_a_whole_line_that_fails_is_reported_once(tmp_path):
    request, _, failures = _failing_request(tmp_path, provider="doubao-tts", text="Hi.Bye.", fail_at={0})

    assert list(DefaultTtsGenerationStrategy().generate(request)) == [""]
    assert failures == [True]


def test_a_split_line_that_fails_midway_is_reported_once_and_voiced_to_the_end(tmp_path):
    """Success, failure, success: the failed clip is marked and the line goes on (it used to stop)."""
    request, manager, failures = _failing_request(tmp_path, provider="gpt-sovits", text="Hi.Bye.Go.", fail_at={1})

    paths = list(DefaultTtsGenerationStrategy().generate(request))

    assert [bool(path) for path in paths] == [True, False, True]
    assert _spoken(manager) == ["Hi.", "Bye.", "Go."]
    assert failures == [True]


def test_every_failed_clip_is_marked_but_the_line_is_reported_once(tmp_path):
    request, manager, failures = _failing_request(tmp_path, provider="gpt-sovits", text="A.B.C.D.", fail_at={0, 2})

    paths = list(DefaultTtsGenerationStrategy().generate(request))

    assert [bool(path) for path in paths] == [False, True, False, True]
    assert failures == [True]


def test_a_line_cancelled_after_its_first_clip_stops_without_a_failure(tmp_path):
    request, manager, failures = _failing_request(tmp_path, provider="gpt-sovits", text="Hi.Bye.Go.", fail_at=set())
    stop = []
    request = dataclasses.replace(request, cancelled=lambda: bool(stop))
    clips = DefaultTtsGenerationStrategy().generate(request)

    assert next(clips)
    stop.append(True)

    assert list(clips) == []
    assert failures == []


def test_a_failed_middle_clip_reaches_the_stage_between_two_voiced_ones(mock_app_runtime, tmp_path):
    request, _, _ = _failing_request(tmp_path, provider="gpt-sovits", text="Hi.Bye.Go.", fail_at={1})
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
    request, manager, failures = _failing_request(tmp_path, provider="doubao-tts", text="   ", fail_at={0})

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


def test_stage_shows_the_failed_voice_notice_after_the_reply_notice_and_clears_it():
    from application.chat.presentation.handlers.presentation import (
        TTS_FAILED_NOTICE_SECONDS,
        CharacterDialogUiHandler,
    )
    from sdk.messages import PresentationMessage

    ui = MagicMock()
    runtime = SimpleNamespace(ui_update_manager=ui, ui_playback=MagicMock(), config=None)
    out = PresentationMessage(audio_path="", name="Alice", text="Hello", asset_id="1", voice_failed=True)

    with patch("application.chat.presentation.handlers.presentation.get_app_runtime", return_value=runtime), patch(
        "application.chat.presentation.handlers.presentation.get_character_by_name", return_value=None
    ), patch(
        "application.chat.presentation.handlers.presentation.resolve_template_locale", return_value="en"
    ):
        CharacterDialogUiHandler().handle(out)

    notices = [entry for entry in ui.post_notification.call_args_list]
    assert notices[-1] == call("Couldn't synthesize Alice's voice for this line", clear_after=TTS_FAILED_NOTICE_SECONDS)
    assert len(notices) == 2


def test_prefetch_url_spells_the_path_like_the_play_event() -> None:
    from application.chat.presentation.updates import StreamingUIUpdateManager

    events: list[dict] = []
    sink = SimpleNamespace(emit=lambda payload: events.append(dict(payload)))
    urls = SimpleNamespace(media_url=lambda raw: f"media://{raw}", avatar_url=lambda *_: "")

    StreamingUIUpdateManager(sink, resource_urls=urls).post_tts_prefetch(str(Path("cache/audio/3.wav")))

    assert events == [{"type": "tts.prefetch", "url": "media://cache/audio/3.wav"}]
