"""The role's skills: a short list in every request, each text read only when needed.

The list names each skill and when it applies; the role reads one with the
``read_skill`` tool (``ai.tools.skill_tools``) before it acts. Users add their own as
files (``core.storage.skill_files``); a new built-in skill is one entry in :data:`ROLE_SKILLS` plus ``session.role_skill_<name>`` and
``session.role_skill_<name>_when`` in every catalog language.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection

SKILLS_CONTEXT_MARKER = "[Shinsekai:skills]"
ALL_SKILLS_CONTEXT_MARKERS: tuple[str, ...] = (SKILLS_CONTEXT_MARKER,)
HANDLE_TASKS_SKILL = "handle_tasks"


def _skill(name: str) -> PromptSpec[TemplateContext, TemplateContext]:
    key = f"session.role_skill_{name}"
    return PromptSpec(id=key, system_builder=lambda: I18nSection("body", key=key))


ROLE_SKILLS: Mapping[str, PromptSpec[TemplateContext, TemplateContext]] = {
    name: _skill(name) for name in (HANDLE_TASKS_SKILL,)
}
"""The built-in skills, by the name they are listed under."""


@dataclass(frozen=True)
class SkillsContextPromptContext(TemplateContext):
    names: tuple[str, ...] = ()
    """Built-in skills this chat offers; each is a key of :data:`ROLE_SKILLS`."""
    own: tuple[tuple[str, str], ...] = ()
    """The user's own skills: name and when to use it, as written in their files."""


def _list_lines(context: SkillsContextPromptContext) -> str:
    builtin = ((name, context.tr(f"session.role_skill_{name}_when")) for name in context.names)
    return "\n".join(f"- {name}: {when}" for name, when in (*builtin, *context.own))


class _SkillsContextSection(Section[SkillsContextPromptContext]):
    def _resolve_children(
        self, context: SkillsContextPromptContext
    ) -> tuple[Section[SkillsContextPromptContext], ...]:
        if not context.names and not context.own:
            return ()
        return (
            TextSection(id="sentinel", priority=10, text=SKILLS_CONTEXT_MARKER),
            I18nSection(id="heading", priority=20, key="session.role_skills_heading"),
            TextSection(id="list", priority=30, text=_list_lines),
        )


def build_skills_context_section() -> Section[SkillsContextPromptContext]:
    return _SkillsContextSection(id="session.context.skills", separator="\n")


SKILLS_CONTEXT_SPEC = PromptSpec(
    id="session.context.skills",
    system_builder=build_skills_context_section,
)

__all__ = [
    "ALL_SKILLS_CONTEXT_MARKERS",
    "HANDLE_TASKS_SKILL",
    "ROLE_SKILLS",
    "SKILLS_CONTEXT_MARKER",
    "SKILLS_CONTEXT_SPEC",
    "SkillsContextPromptContext",
    "build_skills_context_section",
]
