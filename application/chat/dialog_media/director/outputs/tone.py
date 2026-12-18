"""The voice engine's emotion cue for a line: inline tags, tone spans or a voice direction.

Which cue it is depends on the engine (``stage_director.adapter_cue_style``); a voice direction
the reply already wrote is kept. Tags and tone spans are written into the voiced words, which
must come back word for word: an answer that changes them is dropped and the line is voiced as
written. It is the one output a Novel Theater line may ask for (tone spans, which the adaptation
cannot write) and it needs words to voice.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from ai.llm.template.session import (
    STAGE_CUE_INLINE_TAGS,
    STAGE_CUE_NONE,
    STAGE_CUE_TONE_SEGMENTS,
    STAGE_CUE_VOICE_INSTRUCTION,
    DirectorAnswerField,
    DirectorPromptPart,
    DirectorRule,
)
from ai.llm.template.session.tts_style import FIXED_INLINE_TAGS_RULE_KEY, fixed_inline_tags_rule_params
from ai.tts.voice_tags import INLINE_VOICE_TAG_RE
from application.chat.dialog_media.director.registry import (
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    director_output,
)
from application.chat.dialog_media.stage_cue_answers import (
    TagGroups,
    accept_voice_instruct,
    accept_voice_text,
    align_tone_segments,
)
from application.chat.dialog_media.stage_director import adapter_cue_style, tag_groups_of
from application.chat.dialog_media.tts_generation import API_TTS_MAX_CHARS
from application.runtime.latency.probe import counted
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class ToneAsk:
    cue_style: str
    tag_groups: TagGroups = ()
    format_segments: Callable[[list[tuple[str, str]]], str] | None = None
    """For tone spans: the engine's way of writing ``(tone, text)`` spans into the voiced text."""


def tone_parts(cue_style: str, tag_groups: TagGroups = ()) -> tuple[DirectorPromptPart, ...]:
    """The prompt parts that ask for ``cue_style``."""
    if cue_style == STAGE_CUE_INLINE_TAGS and tag_groups:
        return (
            DirectorRule(
                "tag_list", FIXED_INLINE_TAGS_RULE_KEY, 20, tuple(fixed_inline_tags_rule_params(tag_groups).items())
            ),
            DirectorRule("tags_rule", "session.stage_cues_tags_rule", 30),
            DirectorAnswerField("voice_text", 20, lambda tr: tr("session.stage_cues_output_voice_text_hint")),
        )
    if cue_style == STAGE_CUE_TONE_SEGMENTS:
        return (
            DirectorRule("segments_rule", "session.stage_cues_segments_rule", 35),
            DirectorAnswerField(
                "segments",
                35,
                lambda tr: [
                    {
                        "tone": tr("session.stage_cues_output_tone_hint"),
                        "text": tr("session.stage_cues_output_segment_text_hint"),
                    }
                ],
            ),
        )
    if cue_style == STAGE_CUE_VOICE_INSTRUCTION:
        return (
            DirectorRule("instruct_rule", "session.stage_cues_instruct_rule", 40),
            DirectorAnswerField("voice_instruct", 40),
        )
    return ()


@director_output
class ToneOutput(DirectorOutput):
    output_id = "tone"
    order = 10
    serves_scripted_lines = True
    needs_speech = True

    def ask(self, line: LineToDirect) -> OutputAsk | None:
        adapter = line.tts_adapter
        cue_style = adapter_cue_style(adapter)
        if cue_style == STAGE_CUE_VOICE_INSTRUCTION and str(getattr(line.message, "voice_instruct", "") or "").strip():
            return None  # a voice direction already written is kept
        if cue_style == STAGE_CUE_NONE:
            return None
        groups = tag_groups_of(adapter) if cue_style == STAGE_CUE_INLINE_TAGS else ()
        segments = getattr(adapter, "format_tone_segments", None) if cue_style == STAGE_CUE_TONE_SEGMENTS else None
        return OutputAsk(self.output_id, tone_parts(cue_style, groups), ToneAsk(cue_style, groups, segments))

    def apply(
        self,
        ask: OutputAsk,
        answer: Mapping[str, Any],
        message: LLMDialogMessage,
        speech: str,
    ) -> dict[str, Any]:
        plan: ToneAsk = ask.data
        if plan.cue_style == STAGE_CUE_INLINE_TAGS:
            voice_text = accept_voice_text(answer.get("voice_text"), speech, plan.tag_groups)
            if voice_text is None and answer.get("voice_text"):
                logger.warning(
                    "Stage cue answer changed the spoken words; the line is voiced untagged",
                    extra=counted("stage_cues.text_rejected"),
                )
            elif voice_text and INLINE_VOICE_TAG_RE.search(voice_text):
                return {"voice_text": voice_text}
        elif plan.cue_style == STAGE_CUE_TONE_SEGMENTS and plan.format_segments is not None:
            segments = align_tone_segments(answer.get("segments"), speech)
            if segments is None and answer.get("segments"):
                logger.warning(
                    "Stage cue answer changed the spoken words; the line is voiced without tones",
                    extra=counted("stage_cues.text_rejected"),
                )
            elif segments and any(tone for tone, _text in segments):
                voice_text = plan.format_segments(segments)
                if len(voice_text) <= API_TTS_MAX_CHARS:
                    return {"voice_text": voice_text}
        elif plan.cue_style == STAGE_CUE_VOICE_INSTRUCTION:
            voice_instruct = accept_voice_instruct(answer.get("voice_instruct"))
            if voice_instruct:
                return {"voice_instruct": voice_instruct}
        return {}


__all__ = ["ToneAsk", "ToneOutput", "tone_parts"]
