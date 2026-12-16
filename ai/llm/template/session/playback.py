"""Pure localized note about the last reply's lines the user did not hear (``[Shinsekai:playback]``).

The lines are the model's own earlier output, quoted as data: they are rendered with
``json.dumps`` inside a :class:`TextSection`, never formatted as a template.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Any

from ai.llm.template.core import (
    I18nSection,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)

PLAYBACK_CONTEXT_MARKER = "[Shinsekai:playback]"
ALL_PLAYBACK_CONTEXT_MARKERS: tuple[str, ...] = (PLAYBACK_CONTEXT_MARKER,)


@dataclass(frozen=True)
class PlaybackNoteLine:
    """One line of the last reply: who says it and its text (untrusted)."""

    speaker: str
    text: str


@dataclass(frozen=True)
class PlaybackNotePromptContext(TemplateContext):
    """The last line the user heard (``None`` when nothing) and the lines not heard in full."""

    said_tail: PlaybackNoteLine | None = None
    unsaid: tuple[PlaybackNoteLine, ...] = ()


def _line(line: PlaybackNoteLine) -> dict[str, Any]:
    return {"speaker": line.speaker, "text": line.text}


def _render_note_json(context: PlaybackNotePromptContext) -> str:
    payload = {
        "said_tail": _line(context.said_tail) if context.said_tail is not None else None,
        "unsaid": [_line(line) for line in context.unsaid],
    }
    return json.dumps(payload, ensure_ascii=False)


class _PlaybackNoteSection(Section[PlaybackNotePromptContext]):
    def _resolve_children(
        self,
        context: PlaybackNotePromptContext,
    ) -> tuple[Section[PlaybackNotePromptContext], ...]:
        if not context.unsaid:
            return ()
        return (
            TextSection(id="sentinel", priority=10, text=PLAYBACK_CONTEXT_MARKER),
            I18nSection(id="note", priority=20, key="session.playback_interrupted_note"),
            TextSection(id="lines", priority=30, text=_render_note_json),
        )


def build_playback_note_section() -> Section[PlaybackNotePromptContext]:
    return _PlaybackNoteSection(id="session.context.playback", separator="\n")


PLAYBACK_NOTE_SPEC = PromptSpec(
    id="session.context.playback",
    system_builder=build_playback_note_section,
)


__all__ = [
    "ALL_PLAYBACK_CONTEXT_MARKERS",
    "PLAYBACK_CONTEXT_MARKER",
    "PLAYBACK_NOTE_SPEC",
    "PlaybackNoteLine",
    "PlaybackNotePromptContext",
    "build_playback_note_section",
]
