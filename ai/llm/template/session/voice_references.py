"""Pure localized session context prompt for inline ``{tag}`` voice reference switching."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import (
    I18nSection,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, XML_DIALOG_FORMAT_ID

VOICE_REFERENCE_CONTEXT_MARKER = "[Shinsekai:voice_refs]"
ALL_VOICE_REFERENCE_CONTEXT_MARKERS: tuple[str, ...] = (
    VOICE_REFERENCE_CONTEXT_MARKER,
)


@dataclass(frozen=True)
class VoiceReferenceTagEntry:
    trigger_tag: str
    emotion: str = ""


@dataclass(frozen=True)
class VoiceReferenceCharacterEntry:
    name: str
    tags: tuple[VoiceReferenceTagEntry, ...] = ()


@dataclass(frozen=True)
class VoiceReferenceContextPromptContext(TemplateContext):
    """Per-session prompt context listing character inline voice ``{tag}`` options."""

    entries: tuple[VoiceReferenceCharacterEntry, ...] = ()
    forbidden_speakers: tuple[str, ...] = ()
    output_format_id: str = DEFAULT_DIALOG_FORMAT_ID
    has_translate_channel: bool = False


def _render_entries(context: VoiceReferenceContextPromptContext) -> str:
    lines: list[str] = []
    for entry in context.entries:
        if not entry.tags:
            continue
        formatted = [
            f"{{{tag.trigger_tag}}} ({tag.emotion})"
            if str(tag.emotion or "").strip()
            else f"{{{tag.trigger_tag}}}"
            for tag in entry.tags
            if str(tag.trigger_tag or "").strip()
        ]
        if formatted:
            lines.append(f"- {entry.name}: {', '.join(formatted)}")
    return "\n".join(lines)


def _first_example_token(context: VoiceReferenceContextPromptContext) -> str:
    for entry in context.entries:
        for tag in entry.tags:
            cleaned = str(tag.trigger_tag or "").strip()
            if cleaned:
                return f"{{{cleaned}}}"
    return "{happy}"


class _VoiceReferenceContextSection(Section[VoiceReferenceContextPromptContext]):
    def _resolve_children(
        self,
        context: VoiceReferenceContextPromptContext,
    ) -> tuple[Section[VoiceReferenceContextPromptContext], ...]:
        rendered_entries = _render_entries(context)
        if not rendered_entries:
            return ()

        example_token = _first_example_token(context)
        if not context.has_translate_channel:
            channel_key = "session.voice_refs_channel_monolingual"
        else:
            fmt_id = str(context.output_format_id or DEFAULT_DIALOG_FORMAT_ID).strip().lower()
            if fmt_id == XML_DIALOG_FORMAT_ID:
                channel_key = "session.voice_refs_channel_xml"
            elif fmt_id == DEFAULT_DIALOG_FORMAT_ID:
                channel_key = "session.voice_refs_channel_json"
            else:
                channel_key = "session.voice_refs_channel_custom"

        children: list[Section[VoiceReferenceContextPromptContext]] = [
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{VOICE_REFERENCE_CONTEXT_MARKER} {ctx.tr('session.voice_refs_header')}",
            ),
            TextSection(
                id="entries",
                priority=20,
                text=rendered_entries,
            ),
        ]
        forbidden = tuple(
            str(name).strip()
            for name in context.forbidden_speakers
            if str(name).strip()
        )
        if forbidden:
            children.append(
                TextSection(
                    id="forbidden_speakers",
                    priority=25,
                    text=lambda ctx, names=forbidden: (
                        f"{ctx.tr('session.voice_refs_forbidden_speakers')}"
                        f"{ctx.tr('session.list_sep_comma').join(names)}"
                    ),
                )
            )
        children.extend(
            (
                I18nSection(
                    id="rule",
                    priority=30,
                    key="session.voice_refs_rule",
                    params=lambda _ctx: {
                        "example_token": example_token,
                        "reset_token": "{}",
                    },
                ),
                I18nSection(
                    id="channel",
                    priority=40,
                    key=channel_key,
                    params=lambda _ctx: {"example_token": example_token},
                ),
            )
        )
        return tuple(children)


def build_voice_reference_context_section() -> Section[VoiceReferenceContextPromptContext]:
    """Return the composite section rendering character inline voice reference tags."""
    return _VoiceReferenceContextSection(
        id="session.context.voice_references",
        separator="\n",
    )


VOICE_REFERENCE_CONTEXT_SPEC = PromptSpec(
    id="session.context.voice_references",
    system_builder=build_voice_reference_context_section,
)


__all__ = [
    "ALL_VOICE_REFERENCE_CONTEXT_MARKERS",
    "VOICE_REFERENCE_CONTEXT_MARKER",
    "VOICE_REFERENCE_CONTEXT_SPEC",
    "VoiceReferenceCharacterEntry",
    "VoiceReferenceContextPromptContext",
    "VoiceReferenceTagEntry",
    "build_voice_reference_context_section",
]
