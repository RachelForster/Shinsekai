"""Pure localized turn-context injection blocks with stable ASCII protocol sentinels."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
import json
from typing import Any

from ai.llm.formats import resolve_dialog_format
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, DialogOutfitHintContext

from ai.llm.template.core import (
    I18nSection,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)

MEMORY_CONTEXT_MARKER = "[Shinsekai:memory]"
LEGACY_MEMORY_CONTEXT_MARKERS: tuple[str, ...] = (
    "[Shinsekai long-term memory context]",
)
ALL_MEMORY_CONTEXT_MARKERS: tuple[str, ...] = (
    MEMORY_CONTEXT_MARKER,
    *LEGACY_MEMORY_CONTEXT_MARKERS,
)

KNOWLEDGE_CONTEXT_MARKER = "[Shinsekai:knowledge]"
LEGACY_KNOWLEDGE_CONTEXT_MARKERS: tuple[str, ...] = (
    "[Shinsekai knowledge context]",
)
ALL_KNOWLEDGE_CONTEXT_MARKERS: tuple[str, ...] = (
    KNOWLEDGE_CONTEXT_MARKER,
    *LEGACY_KNOWLEDGE_CONTEXT_MARKERS,
)

OUTFIT_CONTEXT_MARKER = "[Shinsekai:outfit]"
LEGACY_OUTFIT_CONTEXT_MARKERS: tuple[str, ...] = (
    "[当前角色服装分组状态]",
)
ALL_OUTFIT_CONTEXT_MARKERS: tuple[str, ...] = (
    OUTFIT_CONTEXT_MARKER,
    *LEGACY_OUTFIT_CONTEXT_MARKERS,
)

RELATION_CONTEXT_MARKER = "[Shinsekai:relation]"
LEGACY_RELATION_CONTEXT_MARKERS: tuple[str, ...] = (
    "[Shinsekai character relation context]",
)
ALL_RELATION_CONTEXT_MARKERS: tuple[str, ...] = (
    RELATION_CONTEXT_MARKER,
    *LEGACY_RELATION_CONTEXT_MARKERS,
)

STATE_CONTEXT_MARKER = "[Shinsekai:state]"
ALL_STATE_CONTEXT_MARKERS: tuple[str, ...] = (STATE_CONTEXT_MARKER,)


def contains_any_context_marker(
    messages: Sequence[Mapping[str, Any]],
    markers: Sequence[str],
) -> bool:
    """Return True if any message content contains one of the canonical or legacy sentinels."""
    for message in messages:
        if not isinstance(message, Mapping):
            continue
        content = str(message.get("content") or "")
        if any(marker in content for marker in markers):
            return True
    return False


def strip_system_messages_with_markers(
    messages: list[dict[str, Any]],
    markers: Sequence[str],
) -> None:
    """In-place remove system context blocks matching canonical or legacy sentinels."""
    prefixes = tuple(markers)
    messages[:] = [
        msg
        for msg in messages
        if not (
            isinstance(msg, Mapping)
            and msg.get("role") == "system"
            and isinstance(msg.get("content"), str)
            and msg["content"].lstrip().startswith(prefixes)
        )
    ]


def _bullet_lines(items: Sequence[str]) -> str:
    lines: list[str] = []
    for raw in items:
        text = str(raw or "").strip()
        if not text:
            continue
        lines.append(text if text.startswith("- ") else f"- {text}")
    return "\n".join(lines)


@dataclass(frozen=True)
class MemoryContextPromptContext(TemplateContext):
    items: tuple[str, ...] = ()
    tiered: bool = False


class _MemoryContextSection(Section[MemoryContextPromptContext]):
    def _resolve_children(
        self,
        context: MemoryContextPromptContext,
    ) -> tuple[Section[MemoryContextPromptContext], ...]:
        bullets = _bullet_lines(context.items)
        if not bullets:
            return ()
        guidance_key = (
            "session.memory_context_tiered_guidance"
            if context.tiered
            else "session.memory_context_simple_guidance"
        )
        return (
            TextSection(id="sentinel", priority=10, text=MEMORY_CONTEXT_MARKER),
            I18nSection(id="guidance", priority=20, key=guidance_key),
            TextSection(id="items", priority=30, text=bullets),
        )


def build_memory_context_section() -> Section[MemoryContextPromptContext]:
    return _MemoryContextSection(id="session.context.memory", separator="\n")


MEMORY_CONTEXT_SPEC = PromptSpec(
    id="session.context.memory",
    system_builder=build_memory_context_section,
)


@dataclass(frozen=True)
class KnowledgeContextPromptContext(TemplateContext):
    items: tuple[str, ...] = ()


class _KnowledgeContextSection(Section[KnowledgeContextPromptContext]):
    def _resolve_children(
        self,
        context: KnowledgeContextPromptContext,
    ) -> tuple[Section[KnowledgeContextPromptContext], ...]:
        bullets = _bullet_lines(context.items)
        if not bullets:
            return ()
        return (
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{KNOWLEDGE_CONTEXT_MARKER} {ctx.tr('session.knowledge_context_header')}",
            ),
            TextSection(id="items", priority=20, text=bullets),
        )


def build_knowledge_context_section() -> Section[KnowledgeContextPromptContext]:
    return _KnowledgeContextSection(id="session.context.knowledge", separator="\n")


KNOWLEDGE_CONTEXT_SPEC = PromptSpec(
    id="session.context.knowledge",
    system_builder=build_knowledge_context_section,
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
                    key="session.outfit_indexed_sprite_rule",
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
        return tuple(children)


def build_outfit_context_section() -> Section[OutfitContextPromptContext]:
    return _OutfitContextSection(id="session.context.outfit", separator="\n")


OUTFIT_CONTEXT_SPEC = PromptSpec(
    id="session.context.outfit",
    system_builder=build_outfit_context_section,
)


@dataclass(frozen=True)
class RelationContextPromptContext(TemplateContext):
    rendered_relations: str = ""


class _RelationContextSection(Section[RelationContextPromptContext]):
    def _resolve_children(
        self,
        context: RelationContextPromptContext,
    ) -> tuple[Section[RelationContextPromptContext], ...]:
        body = context.rendered_relations.strip()
        if not body:
            return ()
        return (
            TextSection(id="sentinel", priority=10, text=RELATION_CONTEXT_MARKER),
            TextSection(id="relations", priority=20, text=body),
        )


def build_relation_context_section() -> Section[RelationContextPromptContext]:
    return _RelationContextSection(id="session.context.relation", separator="\n")


RELATION_CONTEXT_SPEC = PromptSpec(
    id="session.context.relation",
    system_builder=build_relation_context_section,
)


@dataclass(frozen=True)
class CharacterStateEntry:
    """One character's mood (a fixed ASCII value), its intensity (0..1) and activity."""

    name: str
    mood: str
    intensity: float
    activity: str = ""


def character_state_line(entry: CharacterStateEntry) -> str:
    """The one-line JSON both the main reply and the stage director read for a character."""
    payload: dict[str, Any] = {
        "character": entry.name,
        "mood": entry.mood,
        "intensity": round(float(entry.intensity), 2),
    }
    if entry.activity.strip():
        payload["activity"] = entry.activity.strip()
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


@dataclass(frozen=True)
class CharacterStateContextPromptContext(TemplateContext):
    entries: tuple[CharacterStateEntry, ...] = ()


class _CharacterStateContextSection(Section[CharacterStateContextPromptContext]):
    def _resolve_children(
        self,
        context: CharacterStateContextPromptContext,
    ) -> tuple[Section[CharacterStateContextPromptContext], ...]:
        if not context.entries:
            return ()
        return (
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{STATE_CONTEXT_MARKER} {ctx.tr('session.character_state_header')}",
            ),
            I18nSection(id="guidance", priority=20, key="session.character_state_guidance"),
            TextSection(
                id="entries",
                priority=30,
                text=lambda ctx: "\n".join(character_state_line(entry) for entry in ctx.entries),
            ),
        )


def build_character_state_context_section() -> Section[CharacterStateContextPromptContext]:
    return _CharacterStateContextSection(id="session.context.character_state", separator="\n")


CHARACTER_STATE_CONTEXT_SPEC = PromptSpec(
    id="session.context.character_state",
    system_builder=build_character_state_context_section,
)


TASKS_CONTEXT_MARKER = "[Shinsekai:tasks]"
ALL_TASKS_CONTEXT_MARKERS: tuple[str, ...] = (TASKS_CONTEXT_MARKER,)
MAX_TASKS_IN_CONTEXT = 5


@dataclass(frozen=True)
class TasksContextPromptContext(TemplateContext):
    """Delegated tasks, oldest first (``taskId``, ``request``, ``status``, ``result``); untrusted."""

    tasks: tuple[Mapping[str, Any], ...] = ()


def _render_task_lines(context: TasksContextPromptContext) -> str:
    recent = context.tasks[-MAX_TASKS_IN_CONTEXT:]
    return "\n".join(json.dumps(dict(task), ensure_ascii=False) for task in recent)


class _TasksContextSection(Section[TasksContextPromptContext]):
    def _resolve_children(
        self,
        context: TasksContextPromptContext,
    ) -> tuple[Section[TasksContextPromptContext], ...]:
        if not context.tasks:
            return ()
        return (
            TextSection(id="sentinel", priority=10, text=TASKS_CONTEXT_MARKER),
            I18nSection(id="heading", priority=20, key="session.agent_tasks_context_heading"),
            TextSection(id="tasks", priority=30, text=_render_task_lines),
        )


def build_tasks_context_section() -> Section[TasksContextPromptContext]:
    return _TasksContextSection(id="session.context.tasks", separator="\n")


TASKS_CONTEXT_SPEC = PromptSpec(
    id="session.context.tasks",
    system_builder=build_tasks_context_section,
)

__all__ = [
    "ALL_KNOWLEDGE_CONTEXT_MARKERS",
    "ALL_MEMORY_CONTEXT_MARKERS",
    "ALL_OUTFIT_CONTEXT_MARKERS",
    "ALL_RELATION_CONTEXT_MARKERS",
    "ALL_STATE_CONTEXT_MARKERS",
    "ALL_TASKS_CONTEXT_MARKERS",
    "CHARACTER_STATE_CONTEXT_SPEC",
    "CharacterStateContextPromptContext",
    "CharacterStateEntry",
    "KNOWLEDGE_CONTEXT_MARKER",
    "KNOWLEDGE_CONTEXT_SPEC",
    "KnowledgeContextPromptContext",
    "LEGACY_KNOWLEDGE_CONTEXT_MARKERS",
    "LEGACY_MEMORY_CONTEXT_MARKERS",
    "LEGACY_OUTFIT_CONTEXT_MARKERS",
    "LEGACY_RELATION_CONTEXT_MARKERS",
    "MEMORY_CONTEXT_MARKER",
    "MEMORY_CONTEXT_SPEC",
    "MemoryContextPromptContext",
    "OUTFIT_CONTEXT_MARKER",
    "OUTFIT_CONTEXT_SPEC",
    "OutfitCharacterEntry",
    "OutfitContextPromptContext",
    "RELATION_CONTEXT_MARKER",
    "RELATION_CONTEXT_SPEC",
    "RelationContextPromptContext",
    "STATE_CONTEXT_MARKER",
    "build_character_state_context_section",
    "build_knowledge_context_section",
    "build_memory_context_section",
    "build_outfit_context_section",
    "build_relation_context_section",
    "character_state_line",
    "contains_any_context_marker",
    "strip_system_messages_with_markers",
    "MAX_TASKS_IN_CONTEXT",
    "TASKS_CONTEXT_MARKER",
    "TASKS_CONTEXT_SPEC",
    "TasksContextPromptContext",
    "build_tasks_context_section",
]
