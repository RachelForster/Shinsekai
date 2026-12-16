"""Stage director: the global switch, the skip table of a request and the timeout breaker."""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.text_processor import TextProcessor
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.adapters.doubao.voice_tags import DOUBAO_VOICE_TAG_GROUPS
from application.chat.dialog_media.director.inputs.character_state import CharacterStateInput
from application.chat.dialog_media.director.inputs.recent_dialogue import RecentDialogueInput
from application.chat.dialog_media.stage_cues import StageCueContext, StageCuesPass, plan_stage_cues
from application.chat.dialog_media.stage_director import (
    STAGE_CUE_SKIP_REASONS,
    DirectorCircuitBreaker,
    adapter_cue_style,
    director_runs,
    director_voice_cue_style,
    stage_director_enabled,
)
from config.models import ApiConfig
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

CHOICES = (("1", "smile"), ("2", "teary eyes"))
LINE = "(sighs) Late again."


class _FakeLlm:
    def __init__(self, answer: Any = '{"motion": "nod", "sprite": "2"}') -> None:
        self.answer = answer
        self.requests: list[list[dict[str, str]]] = []

    def chat(self, messages: list[dict[str, str]], stream: bool = False, **_kwargs: Any) -> Any:
        self.requests.append(messages)
        answer = self.answer() if callable(self.answer) else self.answer
        if isinstance(answer, Exception):
            raise answer
        return answer

    def cancel(self) -> None:
        pass


def _config(enabled: bool | None = True) -> SimpleNamespace:
    api = ApiConfig() if enabled is None else ApiConfig(stage_director_enabled=enabled)
    return SimpleNamespace(config=SimpleNamespace(api_config=api, system_config=SimpleNamespace(ui_language="en")))


def _runtime(adapter: Any, config: Any) -> SimpleNamespace:
    return SimpleNamespace(
        tts_manager=SimpleNamespace(tts_adapter=adapter), text_processor=TextProcessor(), config=config
    )


def _pass(llm: _FakeLlm, **kwargs: Any) -> StageCuesPass:
    return StageCuesPass(adapter_factory=lambda _config: llm, timeout=kwargs.pop("timeout", 2.0), **kwargs)


def _line(**fields: Any) -> LLMDialogMessage:
    return LLMDialogMessage(name="Ruri", text=fields.pop("text", LINE), asset_id=fields.pop("asset_id", "1"), **fields)


def _skips(caplog) -> list[str]:
    return [record.reason for record in caplog.records if getattr(record, "event", "") == "stage_cues.skipped"]


def test_old_configs_default_on_and_explicit_off_directs_only_two_step_engines() -> None:
    plain, doubao = SimpleNamespace(), DoubaoTtsAdapter(api_key="k")

    assert stage_director_enabled(_config(None)) is True
    assert stage_director_enabled(ApiConfig()) is True
    assert stage_director_enabled(_config(False)) is False
    # No readable ApiConfig (bare stand-ins) is compatibility mode, as before the switch existed.
    assert stage_director_enabled(None) is False and stage_director_enabled(SimpleNamespace()) is False
    assert director_runs(plain, _config(True)) is True
    assert director_runs(plain, _config(False)) is False
    assert director_runs(doubao, _config(False)) is True
    # Old saved keys that switched two-step off are ignored: Doubao is directed in compatibility mode regardless.
    assert director_runs(DoubaoTtsAdapter(api_key="k", emotion_cue_two_step=False), _config(False)) is True


def test_explicit_off_sends_nothing_for_a_plain_engine_and_directs_doubao_as_before(caplog) -> None:
    caplog.set_level("INFO")
    llm = _FakeLlm('{"voice_text": "[sighs] Late again.", "motion": "sink", "sprite": "2"}')
    stage_cues = _pass(llm)
    message = _line()

    assert stage_cues.apply(_runtime(SimpleNamespace(), _config(False)), message, character_name="Ruri") is message
    assert llm.requests == [] and _skips(caplog) == ["compat_mode"]

    result = stage_cues.apply(
        _runtime(DoubaoTtsAdapter(api_key="k"), _config(False)), message, character_name="Ruri", sprite_choices=CHOICES
    )
    # Compatibility mode keeps today's request: no expressions are offered or taken.
    assert result.voice_text == "[sighs] Late again." and result.motion == "sink" and result.asset_id == "1"
    assert '"sprite"' not in llm.requests[-1][0]["content"]


def test_switch_on_with_an_engine_without_voice_cues_still_asks_for_expression_and_motion() -> None:
    llm = _FakeLlm('{"motion": "nod", "sprite": "2"}')

    result = _pass(llm).apply(
        _runtime(SimpleNamespace(), _config(True)), _line(), character_name="Ruri", sprite_choices=CHOICES
    )

    assert result.motion == "nod" and result.asset_id == "2" and result.text == LINE
    system, user = llm.requests[-1][0]["content"], llm.requests[-1][1]["content"]
    assert '"sprite"' in system and '"motion"' in system and '"voice_text"' not in system
    assert "teary eyes" in user and "Late again." in user


@pytest.mark.parametrize(("answer", "kept"), [('{"sprite": "9"}', True), ('{"sprite": "-1"}', False), ("{}", False)])
def test_an_expression_that_was_not_offered_is_rejected_and_the_reply_choice_kept(caplog, answer, kept) -> None:
    result = _pass(_FakeLlm(answer)).apply(
        _runtime(SimpleNamespace(), _config(True)), _line(motion="nod"), character_name="Ruri", sprite_choices=CHOICES
    )

    assert result.asset_id == "1"
    rejected = [r for r in caplog.records if getattr(r, "event", "") == "stage_cues.sprite_rejected"]
    assert bool(rejected) is kept


def test_an_offered_id_written_with_a_leading_zero_is_accepted() -> None:
    result = _pass(_FakeLlm('{"sprite": "02"}')).apply(
        _runtime(SimpleNamespace(), _config(True)), _line(motion="nod"), character_name="Ruri", sprite_choices=CHOICES
    )

    assert result.asset_id == "2"


@pytest.mark.parametrize("answer", ["not json", RuntimeError("down"), '{"sprite": 2.5, "motion": "dance"}'])
def test_bad_answers_keep_the_line_unchanged_with_the_director_on(answer: Any) -> None:
    message = _line()

    result = _pass(_FakeLlm(answer)).apply(
        _runtime(SimpleNamespace(), _config(True)), message, character_name="Ruri", sprite_choices=CHOICES
    )

    assert result.model_dump() == message.model_dump()


def test_a_reply_without_any_emotion_written_is_still_directed(caplog) -> None:
    caplog.set_level("INFO")
    llm = _FakeLlm('{"voice_instruct": "tired, quiet", "motion": ""}')
    adapter = SimpleNamespace(supports_voice_instruction=True)

    result = _pass(llm).apply(_runtime(adapter, _config(True)), _line(text="Late again."), character_name="Ruri")

    assert len(llm.requests) == 1 and _skips(caplog) == []
    assert result.voice_instruct == "tired, quiet"


@pytest.mark.parametrize(
    ("adapter", "message", "choices", "reason"),
    [
        (SimpleNamespace(), LLMDialogMessage(name="NARR", text="Rain."), CHOICES, "text_only"),
        (SimpleNamespace(), _line(), CHOICES, "compat_mode"),
        (SimpleNamespace(), _line(motion="nod"), CHOICES[:1], "nothing_to_decide"),
        (SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups={}), _line(motion="nod"), (), "nothing_to_decide"),
    ],
)
def test_each_request_level_skip_is_logged_with_its_reason(caplog, adapter, message, choices, reason) -> None:
    caplog.set_level("INFO")
    llm = _FakeLlm()
    config = _config(reason != "compat_mode")

    result = _pass(llm).apply(_runtime(adapter, config), message, character_name="Ruri", sprite_choices=choices)

    assert result is message and llm.requests == []
    assert _skips(caplog) == [reason] and reason in STAGE_CUE_SKIP_REASONS


def test_context_is_read_only_for_a_request_and_shown_to_the_director() -> None:
    reads: list[int] = []

    def context() -> StageCueContext:
        reads.append(1)
        return StageCueContext(
            parts=(
                *RecentDialogueInput.parts_for((("user", "Go on, then."),)),
                *CharacterStateInput.parts_for("tired"),
            )
        )

    llm = _FakeLlm('{"motion": ""}')
    stage_cues = _pass(llm)
    stage_cues.apply(_runtime(SimpleNamespace(), _config(False)), _line(), character_name="Ruri", context=context)
    assert reads == []

    stage_cues.apply(_runtime(SimpleNamespace(), _config(True)), _line(), character_name="Ruri", context=context)
    assert reads == [1]
    user = llm.requests[-1][1]["content"]
    assert '"text": "Go on, then."' in user and "tired" in user


class _Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


def test_the_breaker_opens_after_three_timeouts_in_a_row_and_recovers(caplog) -> None:
    clock = _Clock()
    breaker = DirectorCircuitBreaker(clock=clock)

    for outcome in ("timeout", "timeout", "answered", "timeout", "timeout"):
        breaker.record(outcome)
    assert breaker.allows() is True
    breaker.record("timeout")
    assert breaker.allows() is False
    [opened] = [r for r in caplog.records if getattr(r, "event", "") == "stage_cues.circuit_open"]
    assert opened.timeouts == 3 and opened.open_sec == 60.0

    clock.now += 59.9
    assert breaker.allows() is False
    clock.now += 0.2
    assert breaker.allows() is True
    # Still failing right after the rest: back to rest at once.
    breaker.record("timeout")
    assert breaker.allows() is False
    clock.now += 61
    breaker.record("answered")
    breaker.record("timeout")
    assert breaker.allows() is True


def test_an_open_breaker_skips_lines_without_waiting(caplog) -> None:
    caplog.set_level("INFO")
    release = threading.Event()
    llm = _FakeLlm(lambda: release.wait(5) and "{}")
    clock = _Clock()
    stage_cues = _pass(llm, timeout=0.02, breaker=DirectorCircuitBreaker(clock=clock))
    runtime = _runtime(SimpleNamespace(), _config(True))
    try:
        for _ in range(3):
            stage_cues.apply(runtime, _line(), character_name="Ruri")
        message = _line()
        assert stage_cues.apply(runtime, message, character_name="Ruri") is message
        assert len(llm.requests) == 3 and _skips(caplog) == ["circuit_open"]

        clock.now += 61
        llm.answer = '{"motion": "nod"}'
        assert stage_cues.apply(runtime, _line(), character_name="Ruri").motion == "nod"
    finally:
        release.set()


def test_engine_cue_styles_for_the_director() -> None:
    fish_like = SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups={})
    instruct = SimpleNamespace(supports_voice_instruction=True)
    doubao_inline = SimpleNamespace(supports_inline_voice_tags=True, inline_voice_tag_groups=DOUBAO_VOICE_TAG_GROUPS)

    assert adapter_cue_style(SimpleNamespace()) == "off"
    assert adapter_cue_style(fish_like) == "off"
    assert adapter_cue_style(instruct) == "voice_instruction"
    assert adapter_cue_style(doubao_inline) == "inline_tags"
    assert director_voice_cue_style(doubao_inline, _config(True)) == "inline_tags"
    assert director_voice_cue_style(doubao_inline, _config(False)) == "off"
    assert director_voice_cue_style(None, _config(True)) == "off"


def test_with_the_switch_on_motion_is_asked_whenever_the_line_has_none() -> None:
    doubao = DoubaoTtsAdapter(api_key="k", stage_cue_motion=False)  # removed key: ignored

    assert plan_stage_cues(doubao, _line()).ask_of("motion") is not None
    plan = plan_stage_cues(doubao, _line(), director_enabled=True, sprite_choices=CHOICES)
    assert plan.ask_of("motion") is not None and plan.ask_of("expression").data == CHOICES
    assert plan_stage_cues(SimpleNamespace(), _line(motion="nod"), director_enabled=True, sprite_choices=CHOICES[:1]) is None
