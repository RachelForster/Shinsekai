"""Localized instructions for rewriting a voice description in isolation."""

from dataclasses import dataclass
import json

from sdk.lang import LocaleCode

from ..core.context import TemplateContext
from ..core.prompt_spec import PromptLanguagePolicy, PromptSpec
from ..core.section import I18nSection


@dataclass(frozen=True)
class VoiceDescriptionContext(TemplateContext):
    description: str
    limit: int


VOICE_DESCRIPTION_SPEC: PromptSpec[VoiceDescriptionContext, VoiceDescriptionContext] = PromptSpec(
    id="generation.voice_description",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    system_builder=lambda: I18nSection(
        "voice_description_system", key="generation.voice_description_system",
        params=lambda ctx: {"limit": ctx.limit},
    ),
    user_builder=lambda: I18nSection(
        "voice_description_user", key="generation.voice_description_user",
        params=lambda ctx: {"description": json.dumps(ctx.description, ensure_ascii=False)},
    ),
)


def render_voice_description_prompts(description: str, *, locale: LocaleCode, limit: int = 500) -> tuple[str, str]:
    ctx = VoiceDescriptionContext(locale=locale, description=description, limit=limit)
    return VOICE_DESCRIPTION_SPEC.render_system(ctx), VOICE_DESCRIPTION_SPEC.render_user(ctx)
