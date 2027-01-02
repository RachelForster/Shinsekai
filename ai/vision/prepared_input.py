"""Pure-Python chat input preparation for text-only turns (no vision/native deps)."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any, Mapping

from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.prompts import UserPromptContext, build_user_prompt_section
from core.media.chat_attachments import chat_attachment_display_text


@dataclass(frozen=True, slots=True)
class PreparedChatInput:
    content: str | list[dict[str, Any]]
    display_text: str
    mode: str
    prompt_context: UserPromptContext | None = None

    def render_content(
        self,
        *,
        background: Mapping[str, str | int] | None = None,
        prefix: str = "",
        suffix: str = "",
        locale: str | None = None,
    ) -> str | list[dict[str, Any]]:
        """Render turn sections while keeping native image blocks intact."""
        context = self.prompt_context
        if context is None:
            text = (
                self.content
                if isinstance(self.content, str)
                else next(
                    (
                        block.get("text", "")
                        for block in self.content
                        if block.get("type") == "text"
                    ),
                    "",
                )
            )
            context = UserPromptContext(user_input=text)
        merged_prefix = "\n\n".join(
            part for part in (context.prefix, prefix) if part and part.strip()
        )
        merged_suffix = "\n\n".join(
            part for part in (context.suffix, suffix) if part and part.strip()
        )
        replace_kwargs: dict[str, Any] = {
            "background": background,
            "prefix": merged_prefix,
            "suffix": merged_suffix,
        }
        if locale is not None:
            replace_kwargs["locale"] = locale
        text = build_user_prompt_section().render(replace(context, **replace_kwargs))
        if isinstance(self.content, str):
            return text
        blocks = [dict(block) for block in self.content]
        for block in blocks:
            if block.get("type") == "text":
                block["text"] = text
                return blocks
        return [{"type": "text", "text": text}, *blocks]


def _prepared_input(
    context: UserPromptContext,
    display_text: str,
    mode: str,
    image_blocks: list[dict[str, Any]] | None = None,
) -> PreparedChatInput:
    text = build_user_prompt_section().render(context)
    content = [{"type": "text", "text": text}, *image_blocks] if image_blocks else text
    return PreparedChatInput(
        content=content,
        display_text=display_text,
        mode=mode,
        prompt_context=context,
    )


def prepare_text_chat_input(
    text: str,
    *,
    locale: LocaleInput = None,
) -> PreparedChatInput:
    """Prepare a text-only chat turn without importing desktop vision facilities."""
    display_text = chat_attachment_display_text(text, [])
    user_text = (
        str(text or "").strip()
        or "Please inspect the attached items and respond to the user."
    )
    active_locale = resolve_dynamic_locale(locale) if locale is not None else None
    context = (
        UserPromptContext(locale=active_locale, user_input=user_text)
        if active_locale is not None
        else UserPromptContext(user_input=user_text)
    )
    return _prepared_input(context, display_text, "text")


__all__ = [
    "PreparedChatInput",
    "_prepared_input",
    "prepare_text_chat_input",
]
