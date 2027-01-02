"""Prompt block: she writes the lines and a short ``act`` note, the director picks expression and motion.

Only sessions whose system prompt does not say this itself (edited by hand, or saved before) get it.
"""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID

STAGE_NOTES_CONTEXT_MARKER = "[Shinsekai:stage_notes]"
ALL_STAGE_NOTES_CONTEXT_MARKERS: tuple[str, ...] = (STAGE_NOTES_CONTEXT_MARKER,)

_ACT_RULE_KEYS: dict[str, str] = {
    "xml_v1": "dialog.xml_r_act",
    "json_v1": "dialog.json_r_act",
    "renpy_v1": "dialog.renpy_r_act",
}


@dataclass(frozen=True)
class StageNotesPromptContext(TemplateContext):
    output_format: str = DEFAULT_DIALOG_FORMAT_ID
    player_name: str = ""
    """The player keeps writing its own sprite."""
    example_line: str = ""
    """One line written this way in the reply format (the caller writes it with the format)."""


def _rule(key: str, **params: str):
    return lambda ctx: f"- {ctx.tr(key, **params)}"


class _StageNotesSection(Section[StageNotesPromptContext]):
    def _resolve_children(
        self,
        context: StageNotesPromptContext,
    ) -> tuple[Section[StageNotesPromptContext], ...]:
        act_key = _ACT_RULE_KEYS.get(str(context.output_format or "").strip().lower(), _ACT_RULE_KEYS["json_v1"])
        children: list[Section[StageNotesPromptContext]] = [
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{STAGE_NOTES_CONTEXT_MARKER} {ctx.tr('session.stage_note_header')}",
            ),
            TextSection(id="directed_rule", priority=20, text=_rule("dialog.r_directed_lines")),
            TextSection(id="act_rule", priority=30, text=_rule(act_key)),
            I18nSection(id="override_rule", priority=40, key="session.stage_note_override_rule"),
        ]
        player = str(context.player_name or "").strip()
        if player:
            children.append(
                TextSection(id="player_rule", priority=25, text=_rule("dialog.directed_lines_player", name=player))
            )
        if str(context.example_line or "").strip():
            children.append(
                TextSection(
                    id="example",
                    priority=50,
                    text=lambda ctx: f"{ctx.tr('session.stage_note_example_prefix')}{ctx.example_line}",
                )
            )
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
