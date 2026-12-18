"""Prompt for the stage director: the separate request that directs one character line.

The request always shows the character, the line as written (its parenthetical action notes are
the main hint) and the words that are voiced. Everything else comes from the director's
registered inputs (what it reads, such as the recent dialogue) and outputs (what it decides, such
as the voice cue, the motion or the expression), each as prompt parts:

* ``DirectorRule``: one catalog entry in the system prompt; two parts with the same id are one rule;
* ``DirectorAnswerField``: one field of the JSON answer the system prompt asks for;
* ``DirectorMaterial``: one labelled piece of the user message.

Everything taken from the conversation (line, dialogue, expression labels, hints) is untrusted
text: it only ever reaches the prompt through ``TextSection``; only catalog entries are formatted.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
import json
from typing import Any, Union

from ai.llm.template.core import (
    I18nSection,
    PromptLanguagePolicy,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)
from sdk.lang import normalize_lang

STAGE_CUE_INLINE_TAGS = "inline_tags"
STAGE_CUE_TONE_SEGMENTS = "tone_segments"
STAGE_CUE_VOICE_INSTRUCTION = "voice_instruction"
STAGE_CUE_NONE = "off"


@dataclass(frozen=True, slots=True)
class DirectorRule:
    """One catalog entry of the system prompt, in ``priority`` order.

    ``params`` are trusted values; ``catalog_params`` name a param and the catalog entry it is.
    """

    id: str
    key: str
    priority: int
    params: tuple[tuple[str, str], ...] = ()
    catalog_params: tuple[tuple[str, str], ...] = ()


@dataclass(frozen=True, slots=True)
class DirectorAnswerField:
    """One field of the JSON answer. ``value(tr)`` shows what goes in it; empty string without one."""

    name: str
    priority: int
    value: Callable[[Callable[[str], str]], Any] | None = None


@dataclass(frozen=True, slots=True)
class DirectorMaterial:
    """One labelled piece of the user message: a catalog label and untrusted ``text``.

    ``block`` puts the text on the lines below its label instead of after it.
    """

    id: str
    label_key: str
    text: str
    priority: int
    block: bool = False


DirectorPromptPart = Union[DirectorRule, DirectorAnswerField, DirectorMaterial]


@dataclass(frozen=True)
class StageCuesPromptContext(TemplateContext):
    """One character line and the parts its request is made of."""

    character_name: str = ""
    line: str = ""
    """The line as written, parenthetical action notes included."""
    speech: str = ""
    """The words that are voiced (action notes removed)."""
    parts: tuple[DirectorPromptPart, ...] = ()


def _of_type(ctx: StageCuesPromptContext, kind: type) -> list[Any]:
    seen: set[str] = set()
    found: list[Any] = []
    for part in ctx.parts:
        if not isinstance(part, kind):
            continue
        name = part.name if isinstance(part, DirectorAnswerField) else part.id
        if name not in seen:
            seen.add(name)
            found.append(part)
    return sorted(found, key=lambda part: part.priority)


def _output_shape(ctx: StageCuesPromptContext) -> str:
    shape = {
        field.name: field.value(ctx.tr) if field.value is not None else ""
        for field in _of_type(ctx, DirectorAnswerField)
    }
    return json.dumps(shape, ensure_ascii=False, separators=(",", ":"))


def _rule(rule: DirectorRule) -> Section[StageCuesPromptContext]:
    def params(ctx: StageCuesPromptContext) -> dict[str, str]:
        return {**dict(rule.params), **{name: ctx.tr(key) for name, key in rule.catalog_params}}

    return I18nSection(rule.id, priority=rule.priority, key=rule.key, params=params)


class _StageCuesSystemSection(Section[StageCuesPromptContext]):
    def _resolve_children(
        self,
        context: StageCuesPromptContext,
    ) -> tuple[Section[StageCuesPromptContext], ...]:
        return (
            I18nSection("intro", priority=10, key="session.stage_cues_system"),
            *(_rule(rule) for rule in _of_type(context, DirectorRule)),
            Section(
                "output",
                priority=60,
                separator=" ",
                children=(
                    I18nSection("lead", priority=10, key="session.stage_cues_output"),
                    TextSection("shape", priority=20, text=_output_shape),
                ),
            ),
        )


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


def _material(material: DirectorMaterial) -> Section[StageCuesPromptContext]:
    text = material.text
    return _labelled(material.id, material.priority, material.label_key, lambda _ctx: text, block=material.block)


class _StageCuesUserSection(Section[StageCuesPromptContext]):
    def _resolve_children(
        self,
        context: StageCuesPromptContext,
    ) -> tuple[Section[StageCuesPromptContext], ...]:
        return (
            *(_material(material) for material in _of_type(context, DirectorMaterial)),
            _labelled("character", 40, "session.stage_cues_user_character", lambda ctx: ctx.character_name),
            _labelled("line", 50, "session.stage_cues_user_line", lambda ctx: ctx.line),
            _labelled("speech", 60, "session.stage_cues_user_speech", lambda ctx: ctx.speech),
        )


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
    parts: Sequence[DirectorPromptPart] = (),
    locale: str | None = None,
) -> tuple[str, str]:
    """Render localized ``(system_prompt, user_prompt)`` for one line's director request."""
    ctx = StageCuesPromptContext(
        locale=normalize_lang(locale) if locale else "zh_CN",
        character_name=str(character_name or ""),
        line=str(line or ""),
        speech=str(speech or ""),
        parts=tuple(parts),
    )
    return STAGE_CUES_SPEC.render_system(ctx), STAGE_CUES_SPEC.render_user(ctx)


__all__ = [
    "DirectorAnswerField",
    "DirectorMaterial",
    "DirectorPromptPart",
    "DirectorRule",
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
