"""Prompt block of a turn nobody asked for: is this a good moment to speak, and how to stay silent."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection

SPEAK_CHECK_CONTEXT_MARKER = "[Shinsekai:speak_check]"
ALL_SPEAK_CHECK_CONTEXT_MARKERS: tuple[str, ...] = (SPEAK_CHECK_CONTEXT_MARKER,)


@dataclass(frozen=True)
class SpeakCheckPromptContext(TemplateContext):
    silent_reply: str = ""
    """The complete reply that says nothing, in the session's output format."""


class _SpeakCheckSection(Section[SpeakCheckPromptContext]):
    def _resolve_children(
        self,
        context: SpeakCheckPromptContext,
    ) -> tuple[Section[SpeakCheckPromptContext], ...]:
        if not context.silent_reply:
            return ()
        return (
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{SPEAK_CHECK_CONTEXT_MARKER} {ctx.tr('session.speak_check_header')}",
            ),
            I18nSection(id="rule", priority=20, key="session.speak_check_rule"),
            I18nSection(id="silent", priority=30, key="session.speak_check_silent"),
            TextSection(id="silent_reply", priority=40, text=context.silent_reply),
            I18nSection(id="speak", priority=50, key="session.speak_check_speak"),
        )


def build_speak_check_section() -> Section[SpeakCheckPromptContext]:
    return _SpeakCheckSection(id="session.context.speak_check", separator="\n")


SPEAK_CHECK_SPEC = PromptSpec(
    id="session.context.speak_check",
    system_builder=build_speak_check_section,
)


__all__ = [
    "ALL_SPEAK_CHECK_CONTEXT_MARKERS",
    "SPEAK_CHECK_CONTEXT_MARKER",
    "SPEAK_CHECK_SPEC",
    "SpeakCheckPromptContext",
    "build_speak_check_section",
]
