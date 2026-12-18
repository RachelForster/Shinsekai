"""Pure localized turn-context injection blocks with stable ASCII protocol sentinels."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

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

RELATION_CONTEXT_MARKER = "[Shinsekai:relation]"
LEGACY_RELATION_CONTEXT_MARKERS: tuple[str, ...] = (
    "[Shinsekai character relation context]",
)
ALL_RELATION_CONTEXT_MARKERS: tuple[str, ...] = (
    RELATION_CONTEXT_MARKER,
    *LEGACY_RELATION_CONTEXT_MARKERS,
)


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

__all__ = [
    "ALL_KNOWLEDGE_CONTEXT_MARKERS",
    "ALL_MEMORY_CONTEXT_MARKERS",
    "ALL_RELATION_CONTEXT_MARKERS",
    "KNOWLEDGE_CONTEXT_MARKER",
    "KNOWLEDGE_CONTEXT_SPEC",
    "KnowledgeContextPromptContext",
    "LEGACY_KNOWLEDGE_CONTEXT_MARKERS",
    "LEGACY_MEMORY_CONTEXT_MARKERS",
    "LEGACY_RELATION_CONTEXT_MARKERS",
    "MEMORY_CONTEXT_MARKER",
    "MEMORY_CONTEXT_SPEC",
    "MemoryContextPromptContext",
    "RELATION_CONTEXT_MARKER",
    "RELATION_CONTEXT_SPEC",
    "RelationContextPromptContext",
    "build_knowledge_context_section",
    "build_memory_context_section",
    "build_relation_context_section",
    "contains_any_context_marker",
    "strip_system_messages_with_markers",
]
