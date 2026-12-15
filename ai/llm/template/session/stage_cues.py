"""Prompt for the stage director: the separate request that directs one character line.

The reply only writes the lines. For each character line this request adds what the reply
tends to leave out: the voice engine's emotion cue (inline tags inside the voiced text, or a
short voice direction), an optional sprite motion and, when the character has expressions to
pick from, the expression. The parenthetical action notes of the line, which are never voiced,
are the main hint; the recent dialogue tells a farewell from irony.

Everything taken from the conversation (line, dialogue, state, expression labels, hint) is
untrusted text: it only ever reaches the prompt through ``TextSection`` or ``json.dumps``.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import json
from typing import Any

from ai.llm.template.core import (
    I18nSection,
    PromptLanguagePolicy,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)
from ai.llm.template.session.tts_style import (
    FIXED_INLINE_TAGS_RULE_KEY,
    fixed_inline_tags_rule_params,
)
from sdk.lang import normalize_lang

STAGE_CUE_INLINE_TAGS = "inline_tags"
STAGE_CUE_TONE_SEGMENTS = "tone_segments"
STAGE_CUE_VOICE_INSTRUCTION = "voice_instruction"
STAGE_CUE_NONE = "off"


@dataclass(frozen=True)
class StageCuesPromptContext(TemplateContext):
    """One character line and which cues to ask for."""

    character_name: str = ""
    line: str = ""
    """The line as written, parenthetical action notes included."""
    speech: str = ""
    """The words that are voiced (action notes removed)."""
    cue_style: str = STAGE_CUE_NONE
    inline_voice_tag_groups: tuple[tuple[str, tuple[str, ...]], ...] = ()
    include_motion: bool = True
    include_expression: bool = False
    sprite_choices: tuple[tuple[str, str], ...] = ()
    """``(sprite id, label)`` of the expressions the director may pick from."""
    sprite_hint: str = ""
    """The sprite id the main reply chose, when it is one of ``sprite_choices``."""
    recent_dialogue: tuple[tuple[str, str], ...] = ()
    """``(speaker, text)``, oldest first; the user's own lines have the speaker ``"user"``."""
    character_state: str = ""
    previous_performance: str = ""
    mood_choices: tuple[str, ...] = ()
    """The moods the director may suggest (fixed ASCII values); empty asks for no mood."""


def _wants_tags(ctx: StageCuesPromptContext) -> bool:
    return ctx.cue_style == STAGE_CUE_INLINE_TAGS and bool(ctx.inline_voice_tag_groups)


def _wants_segments(ctx: StageCuesPromptContext) -> bool:
    return ctx.cue_style == STAGE_CUE_TONE_SEGMENTS


def _wants_instruct(ctx: StageCuesPromptContext) -> bool:
    return ctx.cue_style == STAGE_CUE_VOICE_INSTRUCTION


def _wants_expression(ctx: StageCuesPromptContext) -> bool:
    return ctx.include_expression and bool(ctx.sprite_choices)


def _wants_mood(ctx: StageCuesPromptContext) -> bool:
    return bool(ctx.mood_choices)


def _has_context(ctx: StageCuesPromptContext) -> bool:
    return bool(ctx.recent_dialogue or ctx.character_state.strip() or ctx.previous_performance.strip())


def _recent_dialogue_text(ctx: StageCuesPromptContext) -> str:
    return "\n".join(
        json.dumps({"speaker": speaker, "text": text}, ensure_ascii=False) for speaker, text in ctx.recent_dialogue
    )


def _sprite_choices_text(ctx: StageCuesPromptContext) -> str:
    return json.dumps(dict(ctx.sprite_choices), ensure_ascii=False, separators=(",", ":"))


def _output_shape(ctx: StageCuesPromptContext) -> str:
    shape: dict[str, Any] = {}
    if _wants_tags(ctx):
        shape["voice_text"] = ctx.tr("session.stage_cues_output_voice_text_hint")
    if _wants_segments(ctx):
        shape["segments"] = [
            {
                "tone": ctx.tr("session.stage_cues_output_tone_hint"),
                "text": ctx.tr("session.stage_cues_output_segment_text_hint"),
            }
        ]
    if _wants_instruct(ctx):
        shape["voice_instruct"] = ""
    if ctx.include_motion:
        shape["motion"] = ""
    if _wants_expression(ctx):
        shape["sprite"] = ""
    if _wants_mood(ctx):
        shape["mood"] = ""
        shape["intensity"] = 0
    return json.dumps(shape, ensure_ascii=False, separators=(",", ":"))


class _StageCuesSystemSection(Section[StageCuesPromptContext]):
    def _resolve_children(
        self,
        context: StageCuesPromptContext,
    ) -> tuple[Section[StageCuesPromptContext], ...]:
        children: list[Section[StageCuesPromptContext]] = [
            I18nSection("intro", priority=10, key="session.stage_cues_system"),
        ]
        if _wants_tags(context):
            children.append(
                I18nSection(
                    "tag_list",
                    priority=20,
                    key=FIXED_INLINE_TAGS_RULE_KEY,
                    params=fixed_inline_tags_rule_params(context.inline_voice_tag_groups),
                )
            )
            children.append(I18nSection("tags_rule", priority=30, key="session.stage_cues_tags_rule"))
        if _wants_segments(context):
            children.append(I18nSection("segments_rule", priority=35, key="session.stage_cues_segments_rule"))
        if _wants_instruct(context):
            children.append(I18nSection("instruct_rule", priority=40, key="session.stage_cues_instruct_rule"))
        if context.include_motion:
            children.append(I18nSection("motion_rule", priority=50, key="session.stage_cues_motion_rule"))
        if _wants_expression(context):
            children.append(I18nSection("expression_rule", priority=52, key="session.stage_cues_expression_rule"))
        if _wants_mood(context):
            children.append(
                I18nSection(
                    "mood_rule",
                    priority=53,
                    key="session.stage_cues_mood_rule",
                    params={"moods": ", ".join(context.mood_choices)},
                )
            )
        if _has_context(context):
            children.append(I18nSection("context_rule", priority=55, key="session.stage_cues_context_rule"))
        if context.previous_performance.strip():
            children.append(I18nSection("previous_rule", priority=56, key="session.stage_cues_previous_rule"))
        children.append(
            Section(
                "output",
                priority=60,
                separator=" ",
                children=(
                    I18nSection("lead", priority=10, key="session.stage_cues_output"),
                    TextSection("shape", priority=20, text=_output_shape),
                ),
            )
        )
        return tuple(children)


def build_stage_cues_system_section() -> Section[StageCuesPromptContext]:
    return _StageCuesSystemSection("stage_cues_system", separator="\n")


def _labelled(
    section_id: str,
    priority: int,
    key: str,
    value: Callable[[StageCuesPromptContext], str],
    *,
    block: bool = False,
) -> Section[StageCuesPromptContext]:
    """``label value`` on one line, or the label with the value on the lines below it."""
    return Section(
        section_id,
        priority=priority,
        separator="\n" if block else "",
        children=(
            I18nSection("label", priority=10, key=key),
            TextSection("value", priority=20, text=value),
        ),
    )


class _StageCuesUserSection(Section[StageCuesPromptContext]):
    def _resolve_children(
        self,
        context: StageCuesPromptContext,
    ) -> tuple[Section[StageCuesPromptContext], ...]:
        children: list[Section[StageCuesPromptContext]] = []
        if context.recent_dialogue:
            children.append(_labelled("recent", 10, "session.stage_cues_user_recent", _recent_dialogue_text, block=True))
        if context.character_state.strip():
            children.append(
                _labelled("state", 20, "session.stage_cues_user_state", lambda ctx: ctx.character_state.strip())
            )
        if context.previous_performance.strip():
            children.append(
                _labelled(
                    "previous", 30, "session.stage_cues_user_previous", lambda ctx: ctx.previous_performance.strip()
                )
            )
        children.extend(
            (
                _labelled("character", 40, "session.stage_cues_user_character", lambda ctx: ctx.character_name),
                _labelled("line", 50, "session.stage_cues_user_line", lambda ctx: ctx.line),
                _labelled("speech", 60, "session.stage_cues_user_speech", lambda ctx: ctx.speech),
            )
        )
        if _wants_expression(context):
            children.append(_labelled("sprites", 70, "session.stage_cues_user_sprites", _sprite_choices_text))
            if context.sprite_hint.strip():
                children.append(
                    _labelled("sprite_hint", 80, "session.stage_cues_user_sprite_hint", lambda ctx: ctx.sprite_hint)
                )
        return tuple(children)


def build_stage_cues_user_section() -> Section[StageCuesPromptContext]:
    return _StageCuesUserSection("stage_cues_user", separator="\n")


STAGE_CUES_SPEC: PromptSpec[StageCuesPromptContext, StageCuesPromptContext] = PromptSpec(
    id="session.stage_cues",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    system_builder=build_stage_cues_system_section,
    user_builder=build_stage_cues_user_section,
)


def render_stage_cues_prompts(
    *,
    character_name: str,
    line: str,
    speech: str,
    cue_style: str,
    inline_voice_tag_groups: tuple[tuple[str, tuple[str, ...]], ...] = (),
    include_motion: bool = True,
    include_expression: bool = False,
    sprite_choices: tuple[tuple[str, str], ...] = (),
    sprite_hint: str = "",
    recent_dialogue: tuple[tuple[str, str], ...] = (),
    character_state: str = "",
    previous_performance: str = "",
    mood_choices: tuple[str, ...] = (),
    locale: str | None = None,
) -> tuple[str, str]:
    """Render localized ``(system_prompt, user_prompt)`` for one line's stage-cue request."""
    ctx = StageCuesPromptContext(
        locale=normalize_lang(locale) if locale else "zh_CN",
        character_name=str(character_name or ""),
        line=str(line or ""),
        speech=str(speech or ""),
        cue_style=str(cue_style or STAGE_CUE_NONE),
        inline_voice_tag_groups=tuple(inline_voice_tag_groups),
        include_motion=bool(include_motion),
        include_expression=bool(include_expression),
        sprite_choices=tuple((str(sprite), str(label)) for sprite, label in sprite_choices),
        sprite_hint=str(sprite_hint or ""),
        recent_dialogue=tuple((str(speaker), str(text)) for speaker, text in recent_dialogue),
        character_state=str(character_state or ""),
        previous_performance=str(previous_performance or ""),
        mood_choices=tuple(str(mood) for mood in mood_choices),
    )
    return STAGE_CUES_SPEC.render_system(ctx), STAGE_CUES_SPEC.render_user(ctx)


__all__ = [
    "STAGE_CUES_SPEC",
    "STAGE_CUE_INLINE_TAGS",
    "STAGE_CUE_NONE",
    "STAGE_CUE_TONE_SEGMENTS",
    "STAGE_CUE_VOICE_INSTRUCTION",
    "StageCuesPromptContext",
    "build_stage_cues_system_section",
    "build_stage_cues_user_section",
    "render_stage_cues_prompts",
]
