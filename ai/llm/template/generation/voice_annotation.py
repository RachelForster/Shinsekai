"""Pure Composite prompt sections for ONNX+LLM voice reference annotation."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import (
    I18nSection,
    PromptLanguagePolicy,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)
from sdk.lang import normalize_lang


@dataclass(frozen=True)
class VoiceAnnotationPromptContext(TemplateContext):
    """Context for enriching ONNX emotion + ASR output via the configured LLM."""

    character_name: str = ""
    character_context: str = ""
    existing_tags: tuple[str, ...] = ()
    clips_payload_json: str = "[]"


def build_voice_annotation_system_section() -> Section[VoiceAnnotationPromptContext]:
    return I18nSection("system", key="generation.voice_annotation_system")


def build_voice_annotation_user_section() -> Section[VoiceAnnotationPromptContext]:
    return Section(
        "voice_annotation_user",
        separator="\n",
        children=(
            Section(
                "character_line",
                priority=10,
                separator=" ",
                children=(
                    I18nSection(
                        "header",
                        priority=10,
                        key="generation.voice_annotation_user_header",
                    ),
                    TextSection(
                        "name",
                        priority=20,
                        text=lambda ctx: ctx.character_name or "-",
                    ),
                ),
            ),
            Section(
                "character_context_block",
                priority=20,
                enabled=lambda ctx: bool(str(ctx.character_context or "").strip()),
                separator="\n",
                children=(
                    I18nSection(
                        "label",
                        priority=10,
                        key="generation.voice_annotation_character_context",
                    ),
                    TextSection(
                        "body",
                        priority=20,
                        text=lambda ctx: ctx.character_context.strip(),
                    ),
                ),
            ),
            Section(
                "existing_tags_block",
                priority=30,
                enabled=lambda ctx: bool(ctx.existing_tags),
                separator="\n",
                children=(
                    I18nSection(
                        "label",
                        priority=10,
                        key="generation.voice_annotation_existing_tags",
                    ),
                    TextSection(
                        "body",
                        priority=20,
                        text=lambda ctx: ", ".join(ctx.existing_tags),
                    ),
                ),
            ),
            Section(
                "clips_block",
                priority=40,
                separator="\n",
                children=(
                    I18nSection(
                        "label",
                        priority=10,
                        key="generation.voice_annotation_clips_header",
                    ),
                    TextSection(
                        "payload",
                        priority=20,
                        text=lambda ctx: ctx.clips_payload_json,
                    ),
                ),
            ),
        ),
    )


VOICE_ANNOTATION_SPEC: PromptSpec[
    VoiceAnnotationPromptContext, VoiceAnnotationPromptContext
] = PromptSpec(
    id="generation.voice_annotation",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    system_builder=build_voice_annotation_system_section,
    user_builder=build_voice_annotation_user_section,
)


def render_voice_annotation_prompts(
    character_name: str,
    clips_payload_json: str,
    *,
    character_context: str = "",
    existing_tags: tuple[str, ...] = (),
    locale: str | None = None,
) -> tuple[str, str]:
    """Render localized ``(system_prompt, user_prompt)`` for voice annotation."""
    ctx = VoiceAnnotationPromptContext(
        locale=normalize_lang(locale) if locale else "zh_CN",
        character_name=str(character_name or ""),
        character_context=str(character_context or ""),
        existing_tags=tuple(existing_tags),
        clips_payload_json=str(clips_payload_json or "[]"),
    )
    return VOICE_ANNOTATION_SPEC.render_system(ctx), VOICE_ANNOTATION_SPEC.render_user(ctx)


__all__ = [
    "VOICE_ANNOTATION_SPEC",
    "VoiceAnnotationPromptContext",
    "build_voice_annotation_system_section",
    "build_voice_annotation_user_section",
    "render_voice_annotation_prompts",
]
