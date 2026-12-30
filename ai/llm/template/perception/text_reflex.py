"""Pure Composite prompt sections for quiet text-only video micro-reflexes."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
import json

from sdk.lang import normalize_lang

from ..core.context import TemplateContext
from ..core.prompt_spec import PromptLanguagePolicy, PromptSpec
from ..core.section import I18nSection, Section, TextSection


@dataclass(frozen=True)
class TextMicroReflexPromptContext(TemplateContext):
    """Pure projection for silent bubble + expression micro-reactions on subtitles."""

    character_name: str = ""
    voice_style: str = ""
    sprite_choices: Mapping[int, str] = field(default_factory=dict)
    subtitles: tuple[str, ...] = ()
    recent_barks: tuple[str, ...] = ()


class _IntroSection(Section[TextMicroReflexPromptContext]):
    def _render_self(self, context: TextMicroReflexPromptContext) -> str:
        char_name = (
            str(context.character_name or "").strip()
            or context.tr("perception.decision_default_character_name")
        )
        voice = (
            str(context.voice_style or "").strip()
            or context.tr("perception.voice_style_default")
        )
        return context.tr(
            "perception.text_reflex_system_intro",
            character=char_name,
            voice=voice,
        )


class _SpriteRuleSection(Section[TextMicroReflexPromptContext]):
    def _render_self(self, context: TextMicroReflexPromptContext) -> str:
        if not context.sprite_choices:
            return context.tr("perception.decision_sprite_none")
        sep = "; " if context.locale == "en" else "；"
        choices = sep.join(
            f"{index} {label}" for index, label in context.sprite_choices.items()
        )
        return context.tr("perception.decision_sprite_choices", choices=choices)


class _RecentBarksSection(Section[TextMicroReflexPromptContext]):
    def _render_self(self, context: TextMicroReflexPromptContext) -> str:
        barks = [b.strip() for b in context.recent_barks if b and b.strip()]
        if not barks:
            return ""
        joined = " / ".join(json.dumps(b[:30], ensure_ascii=False) for b in barks)
        lines = [context.tr("perception.text_reflex_user_recent_barks", barks=joined)]
        if barks[-1].endswith(("？", "?")):
            lines.append(context.tr("perception.text_reflex_user_no_question"))
        return "\n".join(lines)


def build_text_micro_reflex_system_section() -> Section[TextMicroReflexPromptContext]:
    return Section(
        "perception_text_reflex_system",
        separator="\n",
        children=(
            _IntroSection("intro", priority=10),
            I18nSection("rules", priority=20, key="perception.text_reflex_system_rules"),
            _SpriteRuleSection("sprite_rule", priority=30),
            I18nSection("footer", priority=40, key="perception.text_reflex_json_footer"),
        ),
    )


def build_text_micro_reflex_user_section() -> Section[TextMicroReflexPromptContext]:
    return Section(
        "perception_text_reflex_user",
        separator="\n",
        children=(
            I18nSection(
                "subs_header",
                priority=10,
                key="perception.text_reflex_user_subtitles_header",
            ),
            TextSection(
                "subs_body",
                priority=20,
                text=lambda ctx: "\n".join(s.strip() for s in ctx.subtitles[-6:] if s and s.strip()),
            ),
            _RecentBarksSection("recent_barks", priority=30),
            I18nSection("closing", priority=40, key="perception.text_reflex_user_closing"),
        ),
    )


TEXT_MICRO_REFLEX_SPEC: PromptSpec[
    TextMicroReflexPromptContext, TextMicroReflexPromptContext
] = PromptSpec(
    id="perception.text_micro_reflex",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    system_builder=build_text_micro_reflex_system_section,
    user_builder=build_text_micro_reflex_user_section,
)


def render_text_micro_reflex_messages(
    *,
    character_name: str,
    voice_style: str = "",
    sprite_choices: Mapping[int, str] | None = None,
    subtitles: tuple[str, ...] = (),
    recent_barks: tuple[str, ...] = (),
    locale: str | None = None,
) -> list[dict[str, str]]:
    ctx = TextMicroReflexPromptContext(
        locale=normalize_lang(locale) if locale else "zh_CN",
        character_name=character_name,
        voice_style=voice_style,
        sprite_choices=dict(sprite_choices or {}),
        subtitles=tuple(subtitles),
        recent_barks=tuple(recent_barks),
    )
    return [
        {"role": "system", "content": TEXT_MICRO_REFLEX_SPEC.render_system(ctx)},
        {"role": "user", "content": TEXT_MICRO_REFLEX_SPEC.render_user(ctx)},
    ]


__all__ = [
    "TEXT_MICRO_REFLEX_SPEC",
    "TextMicroReflexPromptContext",
    "build_text_micro_reflex_system_section",
    "build_text_micro_reflex_user_section",
    "render_text_micro_reflex_messages",
]
