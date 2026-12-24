"""Pure Composite prompt sections for AI Chat Stage theme design."""

from __future__ import annotations

from dataclasses import dataclass

from sdk.lang import normalize_lang

from ..core.context import TemplateContext
from ..core.prompt_spec import PromptLanguagePolicy, PromptSpec
from ..core.section import I18nSection, Section, TextSection


@dataclass(frozen=True)
class ChatThemeDesignPromptContext(TemplateContext):
    """Context for AI chat theme generation and refinement."""

    user_prompt: str = ""
    current_tokens_json: str = ""
    mode: str = "refine"


@dataclass(frozen=True)
class ChatThemeDesignUserSection(Section[ChatThemeDesignPromptContext]):
    """Composite user prompt section switching between refine and fresh modes."""

    def _resolve_children(
        self, context: ChatThemeDesignPromptContext
    ) -> tuple[Section[ChatThemeDesignPromptContext], ...]:
        tokens_text = str(context.current_tokens_json or "").strip()
        is_refine = context.mode != "fresh" and bool(tokens_text)
        mode_section = I18nSection(
            "mode_note",
            priority=10,
            key=(
                "generation.chat_theme_design_user_refine"
                if is_refine
                else "generation.chat_theme_design_user_fresh"
            ),
        )
        request_section: Section[ChatThemeDesignPromptContext] = TextSection(
            "user_request",
            priority=30,
            text=lambda ctx: str(ctx.user_prompt or "").strip(),
        )
        if not is_refine:
            return (mode_section, request_section)
        tokens_section: Section[ChatThemeDesignPromptContext] = TextSection(
            "current_tokens_json",
            priority=20,
            text=lambda ctx: str(ctx.current_tokens_json or "").strip(),
        )
        return (mode_section, tokens_section, request_section)


def build_chat_theme_design_system_section() -> Section[ChatThemeDesignPromptContext]:
    return I18nSection(
        "chat_theme_design_system",
        key="generation.chat_theme_design_system",
    )


def build_chat_theme_design_user_section() -> Section[ChatThemeDesignPromptContext]:
    return ChatThemeDesignUserSection(
        "chat_theme_design_user",
        separator="\n\n",
    )


CHAT_THEME_DESIGN_SPEC: PromptSpec[
    ChatThemeDesignPromptContext, ChatThemeDesignPromptContext
] = PromptSpec(
    id="generation.chat_theme_design",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    system_builder=build_chat_theme_design_system_section,
    user_builder=build_chat_theme_design_user_section,
)


def render_chat_theme_design_prompts(
    user_prompt: str,
    *,
    current_tokens_json: str = "",
    mode: str = "refine",
    locale: str | None = None,
) -> tuple[str, str]:
    normalized_mode = "fresh" if str(mode or "").strip().lower() == "fresh" else "refine"
    ctx = ChatThemeDesignPromptContext(
        locale=normalize_lang(locale) if locale else "zh_CN",
        user_prompt=user_prompt,
        current_tokens_json=current_tokens_json,
        mode=normalized_mode,
    )
    return (
        CHAT_THEME_DESIGN_SPEC.render_system(ctx),
        CHAT_THEME_DESIGN_SPEC.render_user(ctx),
    )


__all__ = [
    "CHAT_THEME_DESIGN_SPEC",
    "ChatThemeDesignPromptContext",
    "ChatThemeDesignUserSection",
    "build_chat_theme_design_system_section",
    "build_chat_theme_design_user_section",
    "render_chat_theme_design_prompts",
]
