"""Host vision description use case for the HTTP AI gateway."""

from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any

from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from application.session_behavior.llm_client import (
    adapter_accepts_response_format,
    extract_chat_completion_text,
)
from config.providers.vision import resolve_vision_model, resolve_vision_provider
from sdk.exception import AppError
from sdk.adapters.usage import usage_feature

MAX_VISION_IMAGE_BYTES = 16 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class GatewayVisionResult:
    """Normalized image description output returned by the vision gateway."""

    description: str
    provider: str
    model: str
    mode: str


def sniff_image_mime_type(image_bytes: bytes, fallback: str = "image/png") -> str:
    """Infer common image MIME type from magic headers."""
    if image_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if image_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if image_bytes.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if image_bytes.startswith(b"RIFF") and image_bytes[8:12] == b"WEBP":
        return "image/webp"
    return fallback


def _validate_image_bytes(image_bytes: bytes) -> None:
    if not image_bytes:
        raise AppError(
            "ai_gateway.invalid_image",
            fallback_message="Image payload is empty.",
            http_status=400,
        )
    if len(image_bytes) > MAX_VISION_IMAGE_BYTES:
        raise AppError(
            "ai_gateway.payload_too_large",
            params={"maxBytes": MAX_VISION_IMAGE_BYTES},
            fallback_message="Image exceeds maximum allowed size (16 MiB).",
            http_status=413,
        )


def describe_gateway_vision(
    *,
    config: Any,
    image_bytes: bytes,
    mime_type: str = "",
    prompt: str = "",
    provider: str | None = None,
    llm_adapter_factory: Any = None,
    vision_manager_factory: Any = None,
) -> GatewayVisionResult:
    """Describe an image using the active native-vision LLM or VisionManager fallback."""
    _validate_image_bytes(image_bytes)
    resolved_mime = str(mime_type or "").strip() or sniff_image_mime_type(image_bytes)

    configure_builtin_runtime_adapters()

    from ai.vision.service import (
        DEFAULT_IMAGE_PROMPT,
        configured_vision_available,
        configured_vision_manager,
    )
    from ai.vision.vision_manager import VisionManager

    resolved_prompt = str(prompt or "").strip() or DEFAULT_IMAGE_PROMPT
    api_config = getattr(getattr(config, "config", None), "api_config", None)
    requested_provider = str(provider or "").strip().lower()
    configured_vision = str(getattr(api_config, "vision_provider", "auto") or "auto").strip().lower()

    if requested_provider in ("", "auto") and configured_vision == "auto":
        getter = getattr(config, "get_llm_api_config", None)
        llm_provider, llm_model, base_url, api_key = getter() if callable(getter) else ("", "", "", "")
        if llm_provider:
            factory = llm_adapter_factory
            if factory is None:
                from ai.llm.adapter_factory import LLMAdapterFactory

                factory = LLMAdapterFactory
            merger = getattr(config, "merged_llm_factory_kwargs", None)
            base_kwargs = {
                "llm_provider": llm_provider,
                "api_key": api_key,
                "base_url": base_url,
                "model": llm_model,
            }
            kwargs = merger(llm_provider, base_kwargs) if callable(merger) else base_kwargs
            try:
                adapter = factory.create_adapter(**kwargs)
            except Exception:
                adapter = None
            if adapter is not None and bool(getattr(adapter, "supports_native_vision", False)):
                b64_data = base64.b64encode(image_bytes).decode("ascii")
                messages = [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": resolved_prompt},
                            {
                                "type": "local_image",
                                "media_type": resolved_mime,
                                "name": "image",
                                "data": b64_data,
                            },
                        ],
                    }
                ]
                chat_kwargs: dict[str, Any] = {}
                if adapter_accepts_response_format(adapter):
                    chat_kwargs["response_format"] = {"type": "text"}
                with usage_feature("plugin"):
                    response = adapter.chat(messages, stream=False, **chat_kwargs)
                text = extract_chat_completion_text(adapter, response).strip()
                if not text:
                    raise AppError(
                        "ai_gateway.vision_failed",
                        fallback_message="Vision model returned an empty description.",
                        http_status=502,
                    )
                return GatewayVisionResult(
                    description=text,
                    provider=str(llm_provider),
                    model=str(llm_model or ""),
                    mode="native",
                )

    if requested_provider and requested_provider != "auto":
        try:
            manager = (
                vision_manager_factory(requested_provider, api_config)
                if callable(vision_manager_factory)
                else VisionManager(requested_provider, api_config=api_config)
            )
        except ValueError as exc:
            raise AppError(
                "ai_gateway.vision_provider_not_found",
                params={"provider": requested_provider},
                fallback_message=str(exc),
                http_status=400,
            ) from exc
        resolved_provider = requested_provider
    else:
        if vision_manager_factory is None and not configured_vision_available(api_config):
            raise AppError(
                "ai_gateway.vision_unavailable",
                fallback_message="No vision backend or native-vision LLM is currently configured.",
                http_status=503,
            )
        manager = (
            vision_manager_factory("auto", api_config)
            if callable(vision_manager_factory)
            else configured_vision_manager(api_config)
        )
        resolved_provider = getattr(manager, "provider", None) or resolve_vision_provider(api_config)

    try:
        with usage_feature("plugin"):
            description = str(manager.describe(image_bytes, resolved_prompt) or "").strip()
    except ImportError as exc:
        raise AppError(
            "ai_gateway.vision_unavailable",
            fallback_message=str(exc),
            http_status=503,
        ) from exc

    if not description:
        raise AppError(
            "ai_gateway.vision_failed",
            fallback_message="Vision model returned an empty description.",
            http_status=502,
        )
    model_name = resolve_vision_model(api_config, str(resolved_provider or "")) if api_config is not None else ""
    return GatewayVisionResult(
        description=description,
        provider=str(resolved_provider or ""),
        model=str(model_name or ""),
        mode="fallback",
    )


__all__ = [
    "GatewayVisionResult",
    "MAX_VISION_IMAGE_BYTES",
    "describe_gateway_vision",
    "sniff_image_mime_type",
]
