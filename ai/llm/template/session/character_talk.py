"""The small window's character: who speaks, and what it hands to the assistant.

How a job is handed over is the chat's own ``handle_tasks`` skill, passed in as text.
"""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection


@dataclass(frozen=True)
class CharacterTalkPromptContext(TemplateContext):
    name: str = ""
    setting: str = ""
    has_memory: bool = False
    """Whether the long-term memory of the chats is there to read and write."""
    handoff_skill: str = ""
    """The text of the ``handle_tasks`` skill; empty when there is no assistant to hand to."""


class _HandoffSection(Section[CharacterTalkPromptContext]):
    def _resolve_children(
        self, context: CharacterTalkPromptContext
    ) -> tuple[Section[CharacterTalkPromptContext], ...]:
        if not context.handoff_skill.strip():
            return ()
        return (
            I18nSection("default", priority=10, key="session.character_talk_handoff"),
            TextSection("skill", priority=20, text=lambda ctx: ctx.handoff_skill.strip()),
        )


def build_character_talk_system_section() -> Section[CharacterTalkPromptContext]:
    return Section(
        id="session.character_talk.system",
        separator="\n\n",
        children=(
            I18nSection("rules", priority=10, key="session.character_talk_system"),
            Section(
                "profile",
                priority=20,
                separator="\n",
                children=(
                    I18nSection(
                        "name",
                        priority=10,
                        key="session.character_talk_profile",
                        params=lambda ctx: {"name": ctx.name.strip()},
                    ),
                    TextSection(
                        "setting",
                        priority=20,
                        text=lambda ctx: ctx.setting.strip() or ctx.tr("session.character_talk_profile_empty"),
                    ),
                ),
            ),
            # The texts must not name the marker of the memory block: recall takes it for a block already there.
            TextSection(
                "memory",
                priority=30,
                text=lambda ctx: ctx.tr(
                    "session.character_talk_memory" if ctx.has_memory else "session.character_talk_memory_off"
                )
                + "\n"
                + ctx.tr("session.character_talk_forget"),
            ),
            _HandoffSection("handoff", priority=40, separator="\n\n"),
        ),
    )


CHARACTER_TALK_SPEC: PromptSpec[CharacterTalkPromptContext, CharacterTalkPromptContext] = PromptSpec(
    id="session.character_talk",
    system_builder=build_character_talk_system_section,
)

__all__ = ["CHARACTER_TALK_SPEC", "CharacterTalkPromptContext"]
