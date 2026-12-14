"""OpenAI-compatible and Anthropic Claude vision adapters."""

from __future__ import annotations

import base64
from typing import Any

from ai.llm.claude_url import normalize_claude_base_url_for_sdk
from ai.vision.adapters.deepseek import _image_media_type
from ai.vision.usage_metering import report_vision_usage
from ai.vision.vision_adapter import VisionAdapter
from config.providers.vision import (
    VISION_BASE_URLS,
    VISION_DEFAULT_MODELS,
    resolve_vision_api_key,
    resolve_vision_base_url,
    resolve_vision_model,
    vision_provider_requires_api_key,
)
from core.adapters import builtin_adapter


def _configured_values(provider: str) -> tuple[str, str, str]:
    from config.config_manager import ConfigManager

    config = ConfigManager().config.api_config
    provider_key = provider.strip().lower()
    api_key = resolve_vision_api_key(config, provider_key)
    base_url = resolve_vision_base_url(config, provider_key)
    model = resolve_vision_model(config, provider_key)
    return api_key, base_url, model


def _response_text(response: Any) -> str:
    choices = getattr(response, "choices", None) or []
    if not choices:
        return ""
    content = getattr(getattr(choices[0], "message", None), "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(block.get("text") or "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        ).strip()
    return str(content or "")


class OpenAICompatibleVisionAdapter(VisionAdapter):
    """Image understanding over an OpenAI-compatible Chat Completions API."""

    provider = ""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        *,
        client: Any | None = None,
    ) -> None:
        if api_key is None or base_url is None or model is None:
            configured_key, configured_url, configured_model = _configured_values(
                self.provider
            )
            api_key = configured_key if api_key is None else api_key
            base_url = configured_url if base_url is None else base_url
            model = configured_model if model is None else model

        self.api_key = str(api_key or "").strip()
        self.base_url = str(
            base_url or VISION_BASE_URLS.get(self.provider, "")
        ).strip()
        self.model = str(
            model or VISION_DEFAULT_MODELS.get(self.provider, "")
        ).strip()
        if vision_provider_requires_api_key(self.provider) and not self.api_key:
            raise ValueError(f"{self.provider} 视觉 API Key 不能为空。")
        if not self.base_url or not self.model:
            raise ValueError(f"{self.provider} 视觉基础 URL 和模型 ID 不能为空。")
        if client is None:
            from openai import OpenAI

            client = OpenAI(
                api_key=self.api_key or "ollama",
                base_url=self.base_url,
            )
        self.client = client

    def describe(self, image_bytes: bytes, prompt: str) -> str:
        media_type = _image_media_type(image_bytes)
        encoded = base64.b64encode(image_bytes).decode("ascii")
        response = self.client.chat.completions.create(
            model=self.model,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": str(prompt or "Describe this image accurately.")},
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": f"data:{media_type};base64,{encoded}",
                            },
                        },
                    ],
                }
            ],
        )
        report_vision_usage(self, response)
        return _response_text(response)


@builtin_adapter("chatgpt", label="OpenAI Vision", order=10)
class ChatGPTVisionAdapter(OpenAICompatibleVisionAdapter):
    provider = "chatgpt"


@builtin_adapter("gemini", label="Gemini Vision", order=50)
class GeminiVisionAdapter(OpenAICompatibleVisionAdapter):
    provider = "gemini"


@builtin_adapter("doubao", label="豆包视觉", order=40)
class DoubaoVisionAdapter(OpenAICompatibleVisionAdapter):
    provider = "doubao"


@builtin_adapter("qwen", label="通义千问视觉", order=80)
class QwenVisionAdapter(OpenAICompatibleVisionAdapter):
    provider = "qwen"


@builtin_adapter("ollama", label="Ollama Vision（本地）", order=70)
class OllamaVisionAdapter(OpenAICompatibleVisionAdapter):
    provider = "ollama"


@builtin_adapter("claude", label="Claude Vision", order=20)
class ClaudeVisionAdapter(VisionAdapter):
    provider = "claude"

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        *,
        client: Any | None = None,
    ) -> None:
        if api_key is None or base_url is None or model is None:
            configured_key, configured_url, configured_model = _configured_values(
                self.provider
            )
            api_key = configured_key if api_key is None else api_key
            base_url = configured_url if base_url is None else base_url
            model = configured_model if model is None else model
        self.api_key = str(api_key or "").strip()
        self.base_url = str(base_url or VISION_BASE_URLS[self.provider]).strip()
        self.model = str(model or VISION_DEFAULT_MODELS[self.provider]).strip()
        if not self.api_key or not self.base_url or not self.model:
            raise ValueError("Claude 视觉的基础 URL、API Key 和模型 ID 都需要填写。")
        if client is None:
            import anthropic

            client = anthropic.Anthropic(
                api_key=self.api_key,
                base_url=normalize_claude_base_url_for_sdk(self.base_url),
            )
        self.client = client

    def describe(self, image_bytes: bytes, prompt: str) -> str:
        media_type = _image_media_type(image_bytes)
        encoded = base64.b64encode(image_bytes).decode("ascii")
        response = self.client.messages.create(
            model=self.model,
            max_tokens=1024,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": media_type,
                                "data": encoded,
                            },
                        },
                        {"type": "text", "text": str(prompt or "Describe this image accurately.")},
                    ],
                }
            ],
        )
        report_vision_usage(self, response)
        blocks = getattr(response, "content", None) or []
        return "\n".join(
            str(getattr(block, "text", "") or "")
            for block in blocks
            if getattr(block, "type", "") == "text"
        ).strip()


__all__ = [
    "ChatGPTVisionAdapter",
    "ClaudeVisionAdapter",
    "DoubaoVisionAdapter",
    "GeminiVisionAdapter",
    "OllamaVisionAdapter",
    "OpenAICompatibleVisionAdapter",
    "QwenVisionAdapter",
]
