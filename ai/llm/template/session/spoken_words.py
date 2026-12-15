"""The rule that a reply's lines hold only spoken words, for turns the stage director directs.

The director picks each line's expression, motion and tone, so the reply has no need to write them
as bracketed notes, which the user would read in the dialogue box.
"""

from __future__ import annotations

from ai.llm.template.core import PromptSpec, Section, TemplateContext, TextSection

SPOKEN_WORDS_CONTEXT_MARKER = "[Shinsekai:spoken_words]"
ALL_SPOKEN_WORDS_CONTEXT_MARKERS: tuple[str, ...] = (SPOKEN_WORDS_CONTEXT_MARKER,)


def build_spoken_words_section() -> Section[TemplateContext]:
    return TextSection(
        id="session.context.spoken_words",
        text=lambda ctx: f"{SPOKEN_WORDS_CONTEXT_MARKER} {ctx.tr('session.spoken_words_rule')}",
    )


SPOKEN_WORDS_SPEC = PromptSpec(
    id="session.context.spoken_words",
    system_builder=build_spoken_words_section,
)


__all__ = [
    "ALL_SPOKEN_WORDS_CONTEXT_MARKERS",
    "SPOKEN_WORDS_CONTEXT_MARKER",
    "SPOKEN_WORDS_SPEC",
    "build_spoken_words_section",
]
