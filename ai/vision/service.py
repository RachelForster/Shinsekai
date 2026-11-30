from __future__ import annotations

__desktop_only__ = True

import importlib.util
from dataclasses import dataclass, replace
from typing import Any, Callable, Iterable, Mapping, Protocol

from ai.llm.template.core.catalog import PROMPT_CATALOG
from ai.llm.template.generation.vision import render_vision_describe_prompt
from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.prompts import UserPromptContext, build_user_prompt_section
from ai.vision.fallback_registry import active_vision_fallback
from ai.vision.message_content import local_image_block
from ai.vision.moondream_adapter import (
    MoondreamPluginUnavailable,
    installed_moondream_directory,
    moondream_model_cached,
)
from ai.vision.vision_manager import VisionManager
from config.vision_defaults import (
    resolve_vision_api_key,
    resolve_vision_base_url,
    resolve_vision_model,
    resolve_vision_provider,
    vision_llm_provider,
    vision_provider_requires_api_key,
)
from core.media.chat_attachments import (
    ResolvedChatAttachment,
    chat_attachment_display_text,
)
from ai.tools.file_tools import file_read


DEFAULT_IMAGE_PROMPT = PROMPT_CATALOG.translate(
    "generation.vision_describe_prompt",
    locale="en",
)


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
            text = self.content if isinstance(self.content, str) else next(
                (block.get("text", "") for block in self.content if block.get("type") == "text"), ""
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
        text = build_user_prompt_section().render(
            replace(context, **replace_kwargs)
        )
        if isinstance(self.content, str):
            return text
        blocks = [dict(block) for block in self.content]
        for block in blocks:
            if block.get("type") == "text":
                block["text"] = text
                return blocks
        return [{"type": "text", "text": text}, *blocks]


def _prepared_input(
    context: UserPromptContext, display_text: str, mode: str,
    image_blocks: list[dict[str, Any]] | None = None,
) -> PreparedChatInput:
    text = build_user_prompt_section().render(context)
    content = [{"type": "text", "text": text}, *image_blocks] if image_blocks else text
    return PreparedChatInput(content=content, display_text=display_text, mode=mode, prompt_context=context)


class VisionDescriber(Protocol):
    def describe(self, image_bytes: bytes, prompt: str) -> str: ...


VisionManagerFactory = Callable[[], VisionDescriber]
FileReader = Callable[[str], Mapping[str, Any]]
FallbackAvailability = Callable[[], bool]


def configured_vision_manager(api_config: Any | None = None) -> VisionDescriber:
    """Follow the saved vision choice, inheriting the active LLM in automatic mode."""
    if api_config is None:
        from config.config_manager import ConfigManager

        api_config = ConfigManager().config.api_config
    provider = _configured_vision_provider(api_config)
    if provider != "auto":
        return VisionManager(provider, api_config=api_config)
    preferred = active_vision_fallback()
    if preferred is not None:
        return preferred.factory()
    return VisionManager("moondream")


def configured_vision_available(api_config: Any | None = None) -> bool:
    """Report whether the configured visual backend has enough runtime configuration."""
    provider = _configured_vision_provider(api_config)
    if provider not in {"auto", "moondream"}:
        try:
            if not vision_llm_provider(provider):
                return provider in VisionManager._adapters
            config = api_config
            if config is None:
                from config.config_manager import ConfigManager

                config = ConfigManager().config.api_config
            api_key_ready = bool(resolve_vision_api_key(config, provider))
            return bool(
                (api_key_ready or not vision_provider_requires_api_key(provider))
                and resolve_vision_base_url(config, provider)
                and resolve_vision_model(config, provider)
                and provider in VisionManager._adapters
            )
        except Exception:
            return False
    if provider == "auto" and active_vision_fallback() is not None:
        return True
    if installed_moondream_directory() is None:
        return False
    if not moondream_model_cached():
        return False
    # The built-in Moondream fallback needs PyTorch at runtime. If it is not
    # importable, describe() would crash the chat turn, so report it unavailable
    # and let the caller show the graceful "install a vision plugin / switch
    # model" guidance instead of leaking a raw missing-module error.
    return importlib.util.find_spec("torch") is not None


def _configured_vision_provider(api_config: Any | None = None) -> str:
    try:
        config = api_config
        if config is None:
            from config.config_manager import ConfigManager

            config = ConfigManager().config.api_config
        value = resolve_vision_provider(config)
    except Exception:
        return "auto"
    return value or "auto"


class ChatVisionService:
    """Prepare image attachments for the active model without provider logic in callers."""

    def __init__(
        self,
        fallback_factory: VisionManagerFactory | None = None,
        *,
        fallback_available: FallbackAvailability | None = None,
        file_reader: FileReader | None = None,
    ) -> None:
        self._fallback_factory = fallback_factory or configured_vision_manager
        self._fallback_available = fallback_available or (
            configured_vision_available
            if fallback_factory is None
            else (lambda: True)
        )
        self._file_reader = file_reader or file_read

    @staticmethod
    def supports_native_images(adapter: Any) -> bool:
        capability = getattr(adapter, "supports_native_vision", None)
        return bool(capability)

    @staticmethod
    def _fallback_unavailable_input(
        context: UserPromptContext,
        images: list[ResolvedChatAttachment],
        display_text: str,
    ) -> PreparedChatInput:
        names = ", ".join(image.name for image in images)
        notice = (
            "Image attachments could not be inspected. The current language model does not support "
            "native image input, and no vision fallback is currently available. "
            f"Uninspected attachments: {names}. Explain this to the user and offer these options: "
            "configure a visual service (for example DeepSeek Vision or local Moondream) in AI Service settings, "
            "switch to a vision-capable model, or describe the images in text."
        )
        return _prepared_input(
            replace(context, attachments=(*context.attachments, notice)),
            display_text, "unavailable",
        )

    def _read_file_attachments(self, attachments: Iterable[ResolvedChatAttachment]) -> str:
        files = [attachment for attachment in attachments if attachment.kind == "file"]
        if not files:
            return ""

        rows = ["Local file attachments (already read by the application):"]
        for attachment in files:
            result = self._file_reader(str(attachment.path))
            rows.append(f"--- BEGIN ATTACHED FILE: {attachment.name} ---")
            if result.get("error"):
                rows.append(f"[Unable to read file: {result['error']}]")
            else:
                rows.append(str(result.get("content") or "[File is empty]"))
                if result.get("truncated"):
                    rows.append("[File content was truncated by the local reader.]")
            rows.append(f"--- END ATTACHED FILE: {attachment.name} ---")
        return "\n".join(rows)

    def prepare(
        self,
        text: str,
        attachments: Iterable[ResolvedChatAttachment],
        *,
        adapter: Any,
        locale: LocaleInput = None,
    ) -> PreparedChatInput:
        resolved = list(attachments)
        images = [attachment for attachment in resolved if attachment.kind == "image"]
        display_text = chat_attachment_display_text(text, resolved)
        file_contents = self._read_file_attachments(resolved)
        user_text = str(text or "").strip() or "Please inspect the attached items and respond to the user."
        active_locale = resolve_dynamic_locale(locale) if locale is not None else None
        context = (
            UserPromptContext(
                locale=active_locale,
                user_input=user_text,
                attachments=(file_contents,) if file_contents else (),
            )
            if active_locale is not None
            else UserPromptContext(
                user_input=user_text,
                attachments=(file_contents,) if file_contents else (),
            )
        )

        if not images:
            return _prepared_input(context, display_text, "text")

        if self.supports_native_images(adapter):
            context = replace(context, attachments=(
                *context.attachments, "Image attachments: " + ", ".join(image.name for image in images),
            ))
            return _prepared_input(
                context, display_text, "native", [local_image_block(image) for image in images],
            )

        try:
            fallback_available = self._fallback_available()
        except Exception:
            fallback_available = False
        if not fallback_available:
            return self._fallback_unavailable_input(context, images, display_text)

        try:
            fallback = self._fallback_factory()
            describe_prompt = render_vision_describe_prompt(
                locale=active_locale or resolve_dynamic_locale(None)
            )
            descriptions: list[str] = []
            for image in images:
                description = fallback.describe(image.path.read_bytes(), describe_prompt).strip()
                descriptions.append(f"Image attachment {image.name}:\n{description or '[No description returned]'}")
        except (MoondreamPluginUnavailable, ImportError):
            # Fallback plugin present but not runnable (e.g. missing torch): degrade
            # to the guidance prompt instead of crashing the chat turn.
            return self._fallback_unavailable_input(context, images, display_text)
        return _prepared_input(
            replace(context, attachments=(*context.attachments, *descriptions)),
            display_text, "fallback",
        )
