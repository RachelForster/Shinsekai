"""Prompt block: actions go into the ``act`` note of a line, and the director picks the expression."""

from __future__ import annotations

from dataclasses import dataclass
import html

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection

STAGE_NOTES_CONTEXT_MARKER = "[Shinsekai:stage_notes]"
ALL_STAGE_NOTES_CONTEXT_MARKERS: tuple[str, ...] = (STAGE_NOTES_CONTEXT_MARKER,)


@dataclass(frozen=True)
class StageNotesPromptContext(TemplateContext):
    example_character: str = ""


def _example(context: StageNotesPromptContext) -> str:
    return context.tr("session.stage_note_example", name=html.escape(context.example_character))


class _StageNotesSection(Section[StageNotesPromptContext]):
    def _resolve_children(
        self,
        context: StageNotesPromptContext,
    ) -> tuple[Section[StageNotesPromptContext], ...]:
        children: list[Section[StageNotesPromptContext]] = [
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{STAGE_NOTES_CONTEXT_MARKER} {ctx.tr('session.stage_note_header')}",
            ),
            I18nSection(id="act_rule", priority=20, key="session.stage_note_act_rule"),
            I18nSection(id="sprite_rule", priority=30, key="session.stage_note_sprite_rule"),
        ]
        if context.example_character.strip():
            children.append(TextSection(id="example", priority=40, text=_example))
        return tuple(children)


def build_stage_notes_section() -> Section[StageNotesPromptContext]:
    return _StageNotesSection(id="session.context.stage_notes", separator="\n")


STAGE_NOTES_SPEC = PromptSpec(
    id="session.context.stage_notes",
    system_builder=build_stage_notes_section,
)


__all__ = [
    "ALL_STAGE_NOTES_CONTEXT_MARKERS",
    "STAGE_NOTES_CONTEXT_MARKER",
    "STAGE_NOTES_SPEC",
    "StageNotesPromptContext",
    "build_stage_notes_section",
]
