"""OpenAI-compatible LLM adapter shared by OpenAI, Gemini, Doubao, Qwen, and Ollama."""

from __future__ import annotations

from collections.abc import Callable, Collection
import threading
from typing import Any

from ai.llm.adapters.common import (
    OPENAI_COMPAT_CHAT_PARAMS,
    close_active_stream,
    filter_adapter_chat_params,
    raise_if_http_client_error,
    send_with_stream_usage,
)
from ai.llm.adapters.service_tier import send_with_service_tier, service_tier_timeout_seconds
from ai.llm.usage_metering import note_standard_send
from ai.vision.message_content import normalize_openai_messages
from core.adapters import builtin_adapter
from sdk.adapters import LLMAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)

_NATIVE_VISION_MODEL_PREFIXES: tuple[str, ...] = (
    "chatgpt-4o",
    "gpt-4o",
    "gpt-4.1",
    "gpt-4.5",
    "gpt-4-turbo",
    "gpt-5",
)


@builtin_adapter("ChatGPT", label="ChatGPT", order=20)
@builtin_adapter(
    "Gemini",
    label="Gemini",
    order=30,
    default_kwargs={
        "supports_streaming_tools": False,
        "unsupported_chat_params": frozenset({"frequency_penalty", "presence_penalty"}),
    },
)
@builtin_adapter("豆包", label="豆包", order=50)
@builtin_adapter("通义千问", label="通义千问", order=60)
@builtin_adapter("Ollama", label="Ollama", order=70)
@builtin_adapter("硅基流动", label="硅基流动", order=71)
@builtin_adapter("智谱", label="智谱", order=72)
@builtin_adapter("ModelScope", label="ModelScope", order=73)
@builtin_adapter("Moonshot", label="Moonshot", order=74)
@builtin_adapter("OpenRouter", label="OpenRouter", order=75)
@builtin_adapter("Groq", label="Groq", order=76)
class OpenAIAdapter(LLMAdapter):
    """Chat Completions adapter supporting configurable provider capability overrides."""

    supported_chat_params = OPENAI_COMPAT_CHAT_PARAMS
    _supports_streaming_tools_override: bool | None = None
    _unsupported_chat_params_override: frozenset[str] | None = None

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str = "gpt-3.5-turbo",
        *,
        supports_streaming_tools: bool | None = None,
        unsupported_chat_params: Collection[str] | None = None,
        service_tier: str | None = None,
        flex_standard_fallback: bool = False,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        from openai import OpenAI

        effective_api_key = (
            api_key
            if str(api_key or "").strip()
            else ("ollama" if str(getattr(self, "provider", "") or "").strip().casefold() == "ollama" else api_key)
        )
        client_kwargs: dict[str, Any] = {"api_key": effective_api_key}
        if base_url:
            client_kwargs["base_url"] = base_url
        self.client = OpenAI(**client_kwargs)
        self.model = model
        self._supports_streaming_tools_override = (
            None if supports_streaming_tools is None else bool(supports_streaming_tools)
        )
        self._unsupported_chat_params_override = (
            None if unsupported_chat_params is None else frozenset(unsupported_chat_params)
        )
        # Optional processing tier (e.g. "flex"); see ``service_tier.py`` for
        # the retry and per-request timeout rules. Standard-price fallback is opt-in.
        self.service_tier = str(service_tier or "").strip() or None
        self.flex_standard_fallback = bool(flex_standard_fallback)
        self._cancel_event = threading.Event()

    @property
    def supports_streaming_tools(self) -> bool:
        override = getattr(self, "_supports_streaming_tools_override", None)
        if override is not None:
            return bool(override)
        return self.provider.casefold() != "gemini"

    @property
    def supports_native_vision(self) -> bool:
        """Opt in only model families known to accept OpenAI image content."""
        model = str(self.model or "").strip().lower()
        return model.startswith(_NATIVE_VISION_MODEL_PREFIXES)

    def cancel(self) -> None:
        """Abort any pending tier backoff wait and close active stream/response handles."""
        cancel_event = getattr(self, "_cancel_event", None)
        if cancel_event is not None:
            cancel_event.set()
        close_active_stream(self)

    @classmethod
    def get_unsupported_chat_params(cls, provider: str) -> set[str]:
        if provider == "Gemini":
            return {"frequency_penalty", "presence_penalty"}
        return set()

    def chat(
        self,
        messages: list[dict[str, Any]],
        stream: bool = False,
        response_format: dict[str, Any] = {"type": "json_object"},
        **kwargs: Any,
    ) -> Any:
        """Send a chat completion request to the OpenAI-compatible provider."""
        cancel_event = getattr(self, "_cancel_event", None)
        if cancel_event is not None:
            cancel_event.clear()
        try:
            filtered = filter_adapter_chat_params(self, kwargs)
            unsupported_override = getattr(
                self, "_unsupported_chat_params_override", None
            )
            unsupported = (
                unsupported_override
                if unsupported_override is not None
                else self.get_unsupported_chat_params(self.provider)
            )
            if unsupported:
                filtered = {
                    key: value
                    for key, value in filtered.items()
                    if key not in unsupported
                }

            use_tools = bool(filtered.get("tools"))
            create_kwargs: dict[str, Any] = {
                "model": self.model,
                "messages": normalize_openai_messages(
                    messages,
                    supports_native_vision=self.supports_native_vision,
                ),
                "stream": stream,
                **filtered,
            }
            # 兼容旧版 max_tokens 参数：新版 OpenAI 模型（o1/o3/o4 等）要求使用 max_completion_tokens
            if (
                "max_tokens" in create_kwargs
                and "max_completion_tokens" not in create_kwargs
            ):
                create_kwargs["max_completion_tokens"] = create_kwargs.pop("max_tokens")
            if not use_tools:
                create_kwargs["response_format"] = response_format

            response = send_with_stream_usage(self, self._create_with_tier_fallback, create_kwargs)
            if response is None:
                return None
            if stream:
                self._current_stream = response
            else:
                self._current_response = response
            return response
        except Exception as exc:
            if isinstance(exc, AppError):
                raise
            raise_if_http_client_error(exc)
            logger.exception(
                "OpenAI chat error [%s]: %s", type(exc).__name__, exc
            )
            return None

    def _tier_completions_create(self, tier: str) -> Callable[..., Any]:
        timeout = service_tier_timeout_seconds(tier)
        with_options = getattr(self.client, "with_options", None)
        if timeout is not None and callable(with_options):
            return with_options(timeout=timeout).chat.completions.create
        return self.client.chat.completions.create

    def _create_standard(self, **kwargs: Any) -> Any:
        response = self.client.chat.completions.create(**kwargs)
        # A failed attempt (e.g. unsupported stream_options) may be retried on Flex.
        note_standard_send(self)
        return response

    def _create_with_tier_fallback(self, create_kwargs: dict[str, Any]) -> Any:
        tier = getattr(self, "service_tier", None)
        if not tier:
            return self._create_standard(**create_kwargs)
        response, tier_supported = send_with_service_tier(
            self._tier_completions_create(tier),
            create_kwargs,
            fallback_create=self._create_standard,
            tier=tier,
            provider=str(getattr(self, "provider", "") or ""),
            standard_fallback=bool(getattr(self, "flex_standard_fallback", False)),
            sleep=getattr(self, "_sleep", None),
            cancel_event=getattr(self, "_cancel_event", None),
        )
        if not tier_supported:
            self.service_tier = None
        return response
