"""Inline voice tags from the director: only the tags are taken, the voiced words stay the line's own.

The director answers with the line copied out and tags put in. Its copy must be the line exactly
(only the spacing right beside a tag may differ); anything else changed, even a decimal point or
a percent sign, voices the line as written, untagged.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.text_processor import TextProcessor
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from application.chat.dialog_media import ResolvedSpriteAsset, TtsGenerationRequest
from application.chat.dialog_media.stage_cue_answers import accept_voice_text
from application.chat.dialog_media.stage_cues import StageCuesPass
from application.chat.dialog_media.tts_generation import DefaultTtsGenerationStrategy
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

GROUPS = tuple(DoubaoTtsAdapter(api_key="k").inline_voice_tag_groups.items())


@pytest.mark.parametrize(
    ("speech", "answer"),
    [
        ("价格是12.5元。", "[sighs] 价格是125元。"),  # decimal point lost
        ("今天零下-5度。", "[sighs] 今天零下5度。"),  # minus sign lost
        ("气温是−3°C。", "[sighs] 气温是3°C。"),  # Unicode minus lost
        ("涨了20%。", "[excited] 涨了20。"),  # percent sign lost
        ("一共5kg。", "[sighs] 一共5KG。"),  # unit rewritten
        ("外面30°C。", "[sighs] 外面30C。"),  # unit symbol dropped
        ("只要$5。", "[happy] 只要5。"),  # currency sign dropped
        ("真是的，又迟到了。", "[sighs] 真是的，又迟到了！"),  # punctuation rewritten
        ("真是的，又迟到了。", "[sighs] 真是的又迟到了。"),  # punctuation dropped
        ("We met in New York.", "[sighs] We met in NewYork."),  # words run together
        ("Late again.", "[sighs] late again."),  # letter case changed
        ("等一下……", "[sighs] 等一下..."),  # ellipsis rewritten
        ("真是的，又迟到了。", "[sighs] 真是的，你又迟到了。"),  # a word added
    ],
)
def test_an_answer_that_changes_any_character_is_rejected(speech: str, answer: str) -> None:
    assert accept_voice_text(answer, speech, GROUPS) is None


@pytest.mark.parametrize(
    ("speech", "answer", "voiced"),
    [
        ("真是的，又迟到了。", "[sighs] 真是的，又迟到了。", "[sighs] 真是的，又迟到了。"),
        ("真是的，又迟到了。", "真是的，[sighs]又迟到了。", "真是的，[sighs]又迟到了。"),
        ("价格是12.5元。", "[sighs]价格是12.5元。", "[sighs]价格是12.5元。"),
        ("涨了-20%，糟了。", "涨了-20%，[sighs] 糟了。", "涨了-20%，[sighs] 糟了。"),
        ("Fine. I'll go.", "Fine. [sighs] I'll go.", "Fine. [sighs] I'll go."),
        # Spacing right beside a tag may differ: the line keeps its own, the tag is put into it.
        ("Fine. I'll go.", "Fine.[sighs]I'll go.", "Fine. [sighs]I'll go."),
        ("真是的，又迟到了。", "  [Sighs]   真是的，又迟到了。 [laughing] ", "[sighs] 真是的，又迟到了。 [laughing]"),
        # Unknown tags are dropped; the known ones stay, written the engine's way.
        ("真是的，又迟到了。", "[Happy][开心]真是的，又迟到了。", "[happy]真是的，又迟到了。"),
        ("真是的，又迟到了。", "[开心] 真是的，又迟到了。", "真是的，又迟到了。"),
        ("真是的，又迟到了。", "真是的，又迟到了。", "真是的，又迟到了。"),
    ],
)
def test_tags_go_into_the_line_itself(speech: str, answer: str, voiced: str) -> None:
    assert accept_voice_text(answer, speech, GROUPS) == voiced


@pytest.mark.parametrize(
    ("speech", "answer"),
    [
        ("价格是12.5元。", "价格是12[sighs].5元。"),
        ("价格是12.5元。", "价格是12.[sighs]5元。"),
        ("今天-5度。", "今天-[sighs]5度。"),
        ("涨了20%。", "涨了20[excited]%。"),
        ("一共5kg。", "一共5[sighs]kg。"),
        ("约在12:30。", "约在12[sighs]:30。"),
        ("Fine, I'll go.", "Fi[sighs]ne, I'll go."),
    ],
)
def test_a_tag_inside_a_number_or_a_word_is_rejected(speech: str, answer: str) -> None:
    assert accept_voice_text(answer, speech, GROUPS) is None


@pytest.mark.parametrize(
    ("speech", "answer", "voiced"),
    [
        ("价格是12.5元。", "价格是[sighs]12.5元。", "价格是[sighs]12.5元。"),
        ("价格是12.5元。", "价格是12.5[sighs]元。", "价格是12.5[sighs]元。"),
        ("We met in New York.", "We met in New [sighs] York.", "We met in New [sighs] York."),
    ],
)
def test_a_tag_beside_a_number_or_between_words_is_kept(speech: str, answer: str, voiced: str) -> None:
    assert accept_voice_text(answer, speech, GROUPS) == voiced


@pytest.mark.parametrize("answer", ["", "   ", None, 3, ["[sighs]"]])
def test_an_empty_or_malformed_answer_is_rejected(answer: Any) -> None:
    assert accept_voice_text(answer, "真是的。", GROUPS) is None


def test_a_line_that_already_holds_bracketed_text_takes_no_tags() -> None:
    # Its own [...] could not be told from a tag the director added.
    assert accept_voice_text("[sighs] 见[注1]。", "见[注1]。", GROUPS) is None


class _FakeLlm:
    def __init__(self, answer: str) -> None:
        self.answer = answer

    def chat(self, _messages: Any, stream: bool = False, **_kwargs: Any) -> str:
        return self.answer

    def cancel(self) -> None:
        pass


def _voiced(line: str, answer: str) -> str:
    """What the voice engine is asked to say for ``line`` after the director answered ``answer``."""
    runtime = SimpleNamespace(
        tts_manager=SimpleNamespace(tts_adapter=DoubaoTtsAdapter(api_key="k")),
        text_processor=TextProcessor(),
        config=None,
    )
    llm = _FakeLlm(answer)
    directed = StageCuesPass(adapter_factory=lambda _config: llm, timeout=2.0).apply(
        runtime, LLMDialogMessage(name="琉璃", text=line, asset_id="1"), character_name="琉璃"
    )
    request = TtsGenerationRequest(
        runtime=runtime,
        character=SimpleNamespace(),
        character_name="琉璃",
        message=directed,
        sprite=ResolvedSpriteAsset(asset_id="1"),
    )
    text, _processor = DefaultTtsGenerationStrategy._speech_input(request)
    return text


def test_a_doubao_line_whose_number_the_director_changed_is_voiced_as_written() -> None:
    assert _voiced("价格是12.5元。", '{"voice_text": "[sighs] 价格是125元。"}') == "价格是12.5元。"
    assert _voiced("（叹气）亏了-3.5%。", '{"voice_text": "[sighs] 亏了3.5%。"}') == "（叹气）亏了-3.5%。"


def test_a_doubao_line_the_director_copied_exactly_is_voiced_with_its_tag() -> None:
    assert _voiced("价格是12.5元。", '{"voice_text": "[sighs] 价格是12.5元。"}') == "[sighs] 价格是12.5元。"
