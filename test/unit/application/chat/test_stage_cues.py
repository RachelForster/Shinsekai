"""Stage cues: one small request per character line after the reply adds voice cues and sprite motion."""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from ai.llm.text_processor import TextProcessor
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from application.chat.dialog_media import ResolvedSpriteAsset, TtsGenerationRequest
from application.chat.dialog_media.stage_cues import (
    StageCuesPass,
    accept_voice_text,
    parse_stage_cues_json,
    plan_stage_cues,
)
from application.chat.dialog_media.tts_generation import DefaultTtsGenerationStrategy
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

LINE = "（叹了口气）真是的，又迟到了。"
SPEECH = "真是的，又迟到了。"


class _FakeLlm:
    """Answers every request with ``answer`` (a string, an exception, or a callable)."""

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.requests: list[list[dict[str, str]]] = []
        self.cancelled = False

    def chat(self, messages: list[dict[str, str]], stream: bool = False, **_kwargs: Any) -> Any:
        self.requests.append(messages)
        answer = self.answer() if callable(self.answer) else self.answer
        if isinstance(answer, Exception):
            raise answer
        return SimpleNamespace(raw=answer)

    def decode_response(self, response: Any) -> Any:
        return SimpleNamespace(content=response.raw)

    def cancel(self) -> None:
        self.cancelled = True

    @property
    def system(self) -> str:
        return self.requests[-1][0]["content"]

    @property
    def user(self) -> str:
        return self.requests[-1][1]["content"]


def _runtime(**doubao: Any) -> SimpleNamespace:
    adapter = DoubaoTtsAdapter(api_key="k", **doubao)
    return SimpleNamespace(
        tts_manager=SimpleNamespace(tts_adapter=adapter),
        text_processor=TextProcessor(),
        config=None,
    )


def _pass(llm: Any, *, timeout: float = 2.0) -> tuple[StageCuesPass, list[Any]]:
    built: list[Any] = []

    def factory(config: Any) -> Any:
        built.append(config)
        return llm

    return StageCuesPass(adapter_factory=factory, timeout=timeout), built


def _line(**fields: Any) -> LLMDialogMessage:
    return LLMDialogMessage(name="琉璃", text=fields.pop("text", LINE), asset_id="1", **fields)


def test_tags_and_motion_from_a_good_answer_are_applied_and_the_shown_text_is_untouched() -> None:
    llm = _FakeLlm('```json\n{"voice_text": "[sighs] 真是的，又迟到了。", "motion": "sink"}\n```')
    stage_cues, _ = _pass(llm)
    message = _line()

    result = stage_cues.apply(_runtime(), message, character_name="琉璃")

    assert result.voice_text == "[sighs] 真是的，又迟到了。"
    assert result.motion == "sink"
    assert result.text == LINE
    assert "voice_text" not in result.model_dump()
    # The model sees the whole line (its action note is the cue) and the words to voice.
    assert LINE in llm.user and SPEECH in llm.user and "琉璃" in llm.user
    assert "[sighs]" in llm.system and "[whispering]" in llm.system and "lean_in" in llm.system
    assert '{"voice_text":' in llm.system and '"motion":""' in llm.system
    assert llm.cancelled is False


def test_usage_of_the_stage_cue_model_is_counted_as_stage_cues() -> None:
    llm = _FakeLlm('{"voice_text": "", "motion": ""}')
    stage_cues, built = _pass(llm)

    stage_cues.apply(_runtime(), _line(), character_name="琉璃")
    stage_cues.apply(_runtime(), _line(), character_name="琉璃")

    assert llm.usage_feature == "stage_cues"
    # The adapter is built once per route, not per line.
    assert len(built) == 1


def test_an_answer_that_rewrites_the_words_is_voiced_untagged() -> None:
    llm = _FakeLlm('{"voice_text": "[sighs] 真是的，你又迟到了！", "motion": "sink"}')
    stage_cues, _ = _pass(llm)

    result = stage_cues.apply(_runtime(), _line(), character_name="琉璃")

    assert result.voice_text == ""
    assert result.motion == "sink"


def test_unknown_tags_are_dropped_and_only_spacing_beside_a_tag_may_change() -> None:
    groups = tuple(DoubaoTtsAdapter(api_key="k").inline_voice_tag_groups.items())

    assert accept_voice_text("[Happy]真是的，[开心] 又迟到了。", SPEECH, groups) == "[happy]真是的，又迟到了。"
    # Punctuation is part of the line: dropping or changing it voices the line untagged.
    assert accept_voice_text("[Happy]真是的 [开心] 又迟到了", SPEECH, groups) is None
    assert accept_voice_text("[happy] 真是的又迟到啦", SPEECH, groups) is None
    assert accept_voice_text("", SPEECH, groups) is None


@pytest.mark.parametrize(
    "answer",
    ["not json at all", '["voice_text"]', RuntimeError("provider down"), '{"voice_text": 3, "motion": "dance"}'],
)
def test_bad_answers_and_failures_keep_the_line_as_written(answer: Any) -> None:
    stage_cues, _ = _pass(_FakeLlm(answer))
    message = _line()

    assert stage_cues.apply(_runtime(), message, character_name="琉璃") is message


def test_a_slow_answer_times_out_and_keeps_the_line_as_written() -> None:
    release = threading.Event()

    def slow() -> str:
        release.wait(5)
        return '{"voice_text": "[sighs] 真是的，又迟到了。", "motion": "sink"}'

    llm = _FakeLlm(slow)
    stage_cues, _ = _pass(llm, timeout=0.05)
    message = _line()
    try:
        assert stage_cues.apply(_runtime(), message, character_name="琉璃") is message
        assert llm.cancelled is True
    finally:
        release.set()


@pytest.mark.parametrize(
    ("answer", "timeout", "outcome"),
    [('{"voice_text": "", "motion": ""}', 2.0, "ok"), (RuntimeError("down"), 2.0, "error"), (None, 0.05, "timeout")],
)
def test_each_stage_cue_request_is_timed_with_its_outcome(caplog, answer: Any, timeout: float, outcome: str) -> None:
    from application.runtime import turn_latency

    release = threading.Event()
    llm = _FakeLlm(answer if answer is not None else lambda: release.wait(5) and "{}")
    stage_cues, _ = _pass(llm, timeout=timeout)
    caplog.set_level("INFO", logger=turn_latency.__name__)
    try:
        stage_cues.apply(_runtime(), _line(), character_name="琉璃")
    finally:
        release.set()

    [record] = [record for record in caplog.records if getattr(record, "event", "") == "stage_cues.call"]
    assert record.outcome == outcome
    assert record.duration_ms >= 0.0
    # Called outside a media item's timing scope: unbound, never tagged as "the turn in progress".
    assert (record.turn_id, record.turn_seq, record.cold_start) == (None, None, None)


@pytest.mark.parametrize("name", ["NARR", "旁白", "narr"])
def test_narration_is_never_sent(name: str) -> None:
    stage_cues, built = _pass(_FakeLlm("{}"))
    message = LLMDialogMessage(name=name, text=LINE)

    assert stage_cues.apply(_runtime(), message, character_name=name) is message
    assert built == []


@pytest.mark.parametrize(
    "tts_adapter",
    [None, SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups={"sound": ("sighs",)})],
)
def test_engines_without_two_step_cues_are_skipped(tts_adapter: Any) -> None:
    stage_cues, built = _pass(_FakeLlm("{}"))
    runtime = SimpleNamespace(tts_manager=SimpleNamespace(tts_adapter=tts_adapter), text_processor=TextProcessor())
    message = _line()

    assert stage_cues.apply(runtime, message, character_name="琉璃") is message
    assert built == []


def test_a_motion_already_written_is_kept_and_not_asked_for() -> None:
    llm = _FakeLlm('{"voice_text": "[sighs] 真是的，又迟到了。", "motion": "jump"}')
    stage_cues, _ = _pass(llm)

    result = stage_cues.apply(_runtime(), _line(motion="nod"), character_name="琉璃")

    assert result.motion == "nod"
    assert result.voice_text == "[sighs] 真是的，又迟到了。"
    assert '"motion"' not in llm.system and "lean_in" not in llm.system


def test_the_translated_line_is_the_one_tagged() -> None:
    llm = _FakeLlm('{"voice_text": "[sighs] もう、また遅刻。", "motion": ""}')
    stage_cues, _ = _pass(llm)

    result = stage_cues.apply(_runtime(), _line(translate="（ため息）もう、また遅刻。"), character_name="琉璃")

    assert "もう、また遅刻。" in llm.user
    assert result.voice_text == "[sighs] もう、また遅刻。"
    assert result.motion == ""


@pytest.mark.parametrize(
    ("style", "asked", "applied"),
    [
        ("inline_tags", {"voice_text", "motion"}, {"voice_text": "[sighs] 真是的，又迟到了。", "motion": "sink"}),
        ("voice_instruction", {"voice_instruct", "motion"}, {"voice_instruct": "叹着气", "motion": "sink"}),
        ("off", {"motion"}, {"motion": "sink", "voice_text": "", "voice_instruct": ""}),
    ],
)
def test_two_step_asks_for_and_applies_exactly_the_chosen_cues(
    style: str, asked: set[str], applied: dict[str, str]
) -> None:
    llm = _FakeLlm(
        '{"voice_text": "[sighs] 真是的，又迟到了。", "voice_instruct": "叹着气", "motion": "sink"}'
    )
    stage_cues, _ = _pass(llm)

    result = stage_cues.apply(_runtime(emotion_cue_style=style), _line(), character_name="琉璃")

    shape = parse_stage_cues_json(llm.system[llm.system.rindex("{") :])
    assert set(shape or {}) == asked
    for field, value in applied.items():
        assert getattr(result, field) == value
    assert ("[sighs]" in llm.system) is (style == "inline_tags")


@pytest.mark.parametrize("style", ["inline_tags", "voice_instruction", "off"])
def test_the_removed_one_step_and_no_motion_keys_of_old_configs_do_not_switch_the_request_off(style: str) -> None:
    llm = _FakeLlm('{"motion": "sink"}')
    stage_cues, built = _pass(llm)

    result = stage_cues.apply(
        _runtime(emotion_cue_two_step=False, stage_cue_motion=False, emotion_cue_style=style),
        _line(voice_text="[sighs] 真是的，又迟到了。", voice_instruct="叹着气") if style != "off" else _line(),
        character_name="A",
    )

    assert len(built) == 1
    assert result.motion == "sink"


def test_a_voice_direction_already_written_is_kept() -> None:
    plan = plan_stage_cues(DoubaoTtsAdapter(api_key="k", emotion_cue_style="voice_instruction"), _line(voice_instruct="轻声"))
    assert plan is not None and plan.cue_style == "off" and plan.include_motion is True


def test_a_line_that_is_only_an_action_asks_for_motion_alone() -> None:
    llm = _FakeLlm('{"voice_text": "[sighs]", "motion": "nod"}')
    stage_cues, _ = _pass(llm)

    result = stage_cues.apply(_runtime(), _line(text="（点了点头）"), character_name="琉璃")

    assert result.motion == "nod"
    assert result.voice_text == ""
    assert "[sighs]" not in llm.system


def _speech_request(message: LLMDialogMessage) -> TtsGenerationRequest:
    runtime = SimpleNamespace(text_processor=TextProcessor({"琉璃": "ルリ"}))
    return TtsGenerationRequest(
        runtime=runtime,
        character=SimpleNamespace(),
        character_name="琉璃",
        message=message,
        sprite=ResolvedSpriteAsset(asset_id="1"),
    )


def test_speech_input_prefers_the_tagged_voice_text() -> None:
    text, processor = DefaultTtsGenerationStrategy._speech_input(
        _speech_request(_line(voice_text="[sighs] 真是的，又迟到了。"))
    )
    assert text == "[sighs] 真是的，又迟到了。"
    assert isinstance(processor, TextProcessor)

    translated, processor = DefaultTtsGenerationStrategy._speech_input(
        _speech_request(_line(translate="（ため息）琉璃、また遅刻。", voice_text="[sighs] 琉璃、また遅刻。"))
    )
    assert translated == "[sighs] ルリ、また遅刻。"
    assert processor is None

    plain, _ = DefaultTtsGenerationStrategy._speech_input(_speech_request(_line()))
    assert plain == LINE


def test_character_line_gets_its_cues_before_the_voice_and_the_sprite_motion(mock_app_runtime) -> None:
    llm = _FakeLlm('{"voice_text": "[sighs] 真是的，又迟到了。", "motion": "sink"}')
    stage_cues, _ = _pass(llm)
    mock_app_runtime.tts_manager = SimpleNamespace(tts_adapter=DoubaoTtsAdapter(api_key="k"))
    mock_app_runtime.text_processor = TextProcessor()
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.return_value = ["only.wav"]

    CharacterMediaHandler(MagicMock(), generation, resolver, stage_cues=stage_cues).handle(
        LLMDialogMessage(name="TestChar", text=LINE, asset_id="1"),
    )

    spoken = generation.generate.call_args.args[0].message
    assert spoken.voice_text == "[sighs] 真是的，又迟到了。"
    shown = mock_app_runtime.presentation_queue.get_nowait()
    # The action in front of the words is for the director; the user reads only the words.
    assert shown.text == "真是的，又迟到了。"
    assert LINE in llm.requests[0][-1]["content"]
    assert shown.motion == "sink"


def test_the_handler_looks_the_characters_state_up_by_its_stable_id(mock_app_runtime) -> None:
    llm = _FakeLlm('{"voice_text": "[sighs] 真是的，又迟到了。", "mood": "sulky", "intensity": 0.6}')
    stage_cues, _ = _pass(llm)
    mock_app_runtime.tts_manager = SimpleNamespace(tts_adapter=DoubaoTtsAdapter(api_key="k"))
    mock_app_runtime.text_processor = TextProcessor()
    character = mock_app_runtime.config.get_character_by_name.return_value
    seen: list[tuple[str, str]] = []
    mock_app_runtime.character_state = SimpleNamespace(
        director_state=lambda key: seen.append(("state", key)) or "",
        previous_performance=lambda key: seen.append(("previous", key)) or "",
        mood_question=lambda key: (("calm", "sulky"), lambda line, mood, _i: seen.append(("mood", mood))),
        note_performance=lambda line, key: seen.append(("performed", key)),
    )
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="7")
    generation = MagicMock()
    generation.generate.return_value = ["only.wav"]

    CharacterMediaHandler(MagicMock(), generation, resolver, stage_cues=stage_cues).handle(
        LLMDialogMessage(name=character.name, text=LINE, asset_id="1"),
    )

    assert character.id and character.id != character.name
    assert seen == [("state", character.id), ("previous", character.id), ("mood", "sulky"), ("performed", character.id)]
