"""The outfit block of a turn: what each character wears, what they can wear, how to change it."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.formats import resolve_dialog_format
from ai.llm.template.core import (
    I18nSection,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, DialogOutfitHintContext

OUTFIT_CONTEXT_MARKER = "[Shinsekai:outfit]"
LEGACY_OUTFIT_CONTEXT_MARKERS: tuple[str, ...] = (
    "[当前角色服装分组状态]",
)
ALL_OUTFIT_CONTEXT_MARKERS: tuple[str, ...] = (
    OUTFIT_CONTEXT_MARKER,
    *LEGACY_OUTFIT_CONTEXT_MARKERS,
)


@dataclass(frozen=True)
class OutfitCharacterEntry:
    name: str
    active_group: str
    locked: bool
    groups: tuple[str, ...]
    sprite_tag_items: tuple[tuple[int, str], ...] = ()


@dataclass(frozen=True)
class OutfitContextPromptContext(TemplateContext):
    entries: tuple[OutfitCharacterEntry, ...] = ()
    media_selection_mode: str = "indexed"
    switch_example_character: str = ""
    switch_example_target_group: str = ""
    output_format_id: str = DEFAULT_DIALOG_FORMAT_ID
    custom_outfit_rule: str = ""
    custom_outfit_example: str = ""
    director_picks_expressions: bool = False
    """The stage director chooses the expressions, so no sprite numbers are listed or asked for."""
    failed_switch_names: tuple[str, ...] = ()
    """Characters whose outfit change in the last reply did not take effect."""


def _failed_switch_lines(context: OutfitContextPromptContext) -> str:
    worn = {item.name: item.active_group for item in context.entries}
    return "\n".join(
        context.tr("session.outfit_switch_failed_note", name=name, active_group=worn.get(name, ""))
        for name in context.failed_switch_names
    )


def _render_outfit_entries(context: OutfitContextPromptContext) -> str:
    lines: list[str] = []
    default_tag = context.tr("session.outfit_default_tag")
    for item in context.entries:
        lock_desc = context.tr(
            "session.outfit_lock_status_locked"
            if item.locked
            else "session.outfit_lock_status_unlocked"
        )
        entry_text = context.tr(
            "session.outfit_character_entry",
            name=item.name,
            active_group=item.active_group,
            lock_desc=lock_desc,
            groups=" / ".join(item.groups),
        )
        if context.media_selection_mode != "semantic" and item.sprite_tag_items:
            formatted_tags = ", ".join(
                f"{sprite_id}: {tag_text or default_tag}"
                for sprite_id, tag_text in item.sprite_tag_items
            )
            entry_text += "\n" + context.tr(
                "session.outfit_group_sprites_line",
                active_group=item.active_group,
                items=formatted_tags,
            )
        lines.append(entry_text)
    return "\n".join(lines)


class _OutfitContextSection(Section[OutfitContextPromptContext]):
    def _resolve_children(
        self,
        context: OutfitContextPromptContext,
    ) -> tuple[Section[OutfitContextPromptContext], ...]:
        if not context.entries:
            return ()
        children: list[Section[OutfitContextPromptContext]] = [
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{OUTFIT_CONTEXT_MARKER} {ctx.tr('session.outfit_header_title')}",
            ),
            I18nSection(
                id="scope_rule",
                priority=20,
                key="session.outfit_scope_rule",
            ),
        ]
        if context.media_selection_mode != "semantic":
            children.append(
                I18nSection(
                    id="sprite_rule",
                    priority=30,
                    key=(
                        "session.outfit_director_sprite_rule"
                        if context.director_picks_expressions
                        else "session.outfit_indexed_sprite_rule"
                    ),
                )
            )
        auto_switch = bool(
            context.switch_example_character and context.switch_example_target_group
        )
        custom_rule = str(context.custom_outfit_rule or "").strip()
        custom_example = str(context.custom_outfit_example or "").strip()
        if not custom_rule:
            fmt = resolve_dialog_format(context.output_format_id)
            hint_ctx = DialogOutfitHintContext(
                locale=str(context.locale or "zh_CN"),
                media_selection_mode=context.media_selection_mode,
                auto_switch_enabled=auto_switch,
                example_character=context.switch_example_character,
                example_target_group=context.switch_example_target_group,
                example_vibe=context.tr("session.outfit_example_vibe"),
                example_speech=context.tr("session.outfit_example_speech"),
            )
            hint = fmt.render_outfit_hint(hint_ctx)
            if hint is None and fmt.format_id != DEFAULT_DIALOG_FORMAT_ID:
                hint = resolve_dialog_format(DEFAULT_DIALOG_FORMAT_ID).render_outfit_hint(
                    hint_ctx
                )
            if hint is not None and str(hint.rule_text or "").strip():
                custom_rule = hint.rule_text.strip()
                raw_example = str(hint.example_line or "").strip()
                if raw_example:
                    prefix = context.tr("session.outfit_switch_example_prefix")
                    custom_example = (
                        raw_example
                        if (not prefix or raw_example.startswith(prefix))
                        else f"{prefix}{raw_example}"
                    )
        if custom_rule:
            if auto_switch:
                children.append(
                    TextSection(
                        id="switch_rule",
                        priority=40,
                        text=custom_rule,
                    )
                )
                if custom_example:
                    children.append(
                        TextSection(
                            id="switch_example",
                            priority=45,
                            text=custom_example,
                        )
                    )
            else:
                children.append(
                    TextSection(
                        id="locked_rule",
                        priority=40,
                        text=custom_rule,
                    )
                )
        children.append(
            TextSection(
                id="entries",
                priority=50,
                text=_render_outfit_entries,
            )
        )
        if context.failed_switch_names:
            children.append(TextSection(id="failed_switch", priority=60, text=_failed_switch_lines))
        return tuple(children)


def build_outfit_context_section() -> Section[OutfitContextPromptContext]:
    return _OutfitContextSection(id="session.context.outfit", separator="\n")


OUTFIT_CONTEXT_SPEC = PromptSpec(
    id="session.context.outfit",
    system_builder=build_outfit_context_section,
)


__all__ = [
    "ALL_OUTFIT_CONTEXT_MARKERS",
    "LEGACY_OUTFIT_CONTEXT_MARKERS",
    "OUTFIT_CONTEXT_MARKER",
    "OUTFIT_CONTEXT_SPEC",
    "OutfitCharacterEntry",
    "OutfitContextPromptContext",
    "build_outfit_context_section",
]
