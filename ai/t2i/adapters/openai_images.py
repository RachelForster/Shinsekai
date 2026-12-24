"""OpenAI Images and OpenAI-compatible cloud text-to-image adapter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Optional

import requests

from ai.t2i.cloud_http import (
    decode_base64_image,
    download_image_bytes,
    encode_reference_image,
    merge_negative_prompt,
    normalize_base_url,
    post_api_json,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter
from sdk.exception.types import AppError

_MIME_EXTENSIONS: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}


@builtin_adapter("openai", label="OpenAI (Compatible)", order=30)
class OpenAIImageT2IAdapter(T2IAdapter):
    """Adapter for OpenAI ``/v1/images/generations`` and ``/v1/images/edits`` APIs."""

    supports_reference_images = True

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "api_key": {
                "type": "str",
                "default": "",
                "secret": True,
                "label": "API Key",
                "labelKey": "api.t2i.extra.apiKey",
            },
            "reuse_llm_key": {
                "type": "bool",
                "default": True,
                "label": "Reuse LLM API Key & Base URL",
                "labelKey": "api.t2i.extra.reuseLlmKey",
            },
            "base_url": {
                "type": "str",
                "default": "https://api.openai.com/v1",
                "label": "API Base URL",
                "labelKey": "api.t2i.extra.baseUrl",
            },
            "model": {
                "type": "str",
                "default": "gpt-image-1",
                "label": "Model",
                "labelKey": "api.t2i.extra.model",
            },
            "size": {
                "type": "str",
                "default": "1024x1024",
                "choices": [
                    "auto",
                    "1024x1024",
                    "1024x1536",
                    "1536x1024",
                    "1792x1024",
                    "1024x1792",
                ],
                "label": "Image Size",
                "labelKey": "api.t2i.extra.size",
            },
            "quality": {
                "type": "str",
                "default": "auto",
                "choices": ["auto", "low", "medium", "high", "standard", "hd"],
                "label": "Quality",
                "labelKey": "api.t2i.extra.quality",
            },
            "background": {
                "type": "str",
                "default": "auto",
                "choices": ["auto", "opaque", "transparent"],
                "label": "Background",
                "labelKey": "api.t2i.extra.background",
            },
            "request_timeout": {
                "type": "float",
                "default": 180,
                "min": 10,
                "label": "Request Timeout (seconds)",
                "labelKey": "api.t2i.extra.timeout",
            },
        }

    def __init__(
        self,
        api_key: str = "",
        base_url: str = "https://api.openai.com/v1",
        model: str = "gpt-image-1",
        size: str = "1024x1024",
        quality: str = "auto",
        background: str = "auto",
        request_timeout: float = 180,
        reuse_llm_key: bool = True,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_base_url(
            base_url,
            "https://api.openai.com/v1",
            strip_suffixes=("/images/generations", "/images/edits"),
        )
        self.model = str(model or "gpt-image-1").strip() or "gpt-image-1"
        self.size = str(size or "1024x1024").strip() or "1024x1024"
        self.quality = str(quality or "auto").strip() or "auto"
        self.background = str(background or "auto").strip() or "auto"
        self.request_timeout = max(10.0, float(request_timeout))
        self.reuse_llm_key = bool(reuse_llm_key)

    def generate_image(
        self,
        prompt: str,
        file_path: Optional[str] = None,
        **kwargs: Any,
    ) -> Optional[str]:
        if not self.api_key:
            raise AppError(
                "t2i_api_key_required",
                params={"provider": "OpenAI"},
                fallback_message="OpenAI T2I API Key is not configured.",
                http_status=400,
            )

        model = str(kwargs.get("model") or self.model).strip() or self.model
        size = str(kwargs.get("size") or self.size).strip() or self.size
        quality = str(kwargs.get("quality") or self.quality).strip() or self.quality
        background = (
            str(kwargs.get("background") or self.background).strip() or self.background
        )
        full_prompt = merge_negative_prompt(prompt, kwargs.get("negative_prompt"))
        is_gpt_image = model.lower().startswith(("gpt-image", "chatgpt-image"))

        ref_paths = [
            path
            for path in (
                kwargs.get("reference_image_path"),
                kwargs.get("last_reference_image_path"),
            )
            if path
        ]

        headers = {"Authorization": f"Bearer {self.api_key}"}
        if ref_paths:
            field_name = "image" if len(ref_paths) == 1 else "image[]"
            files = []
            for idx, ref in enumerate(ref_paths):
                mime, _, raw_bytes = encode_reference_image(ref)
                ext = _MIME_EXTENSIONS.get(mime, ".png")
                files.append((field_name, (f"ref_{idx}{ext}", raw_bytes, mime)))

            form_data: dict[str, str] = {
                "model": model,
                "prompt": full_prompt,
                "n": "1",
            }
            if size != "auto":
                form_data["size"] = size
            if quality != "auto":
                form_data["quality"] = quality
            if is_gpt_image and background != "auto":
                form_data["background"] = background

            data = post_api_json(
                f"{self.base_url}/images/edits",
                provider="OpenAI",
                headers=headers,
                data=form_data,
                files=files,
                timeout=self.request_timeout,
                post_fn=requests.post,
            )
        else:
            payload: dict[str, Any] = {
                "model": model,
                "prompt": full_prompt,
                "n": 1,
            }
            if size != "auto" or is_gpt_image:
                payload["size"] = size
            if quality != "auto":
                payload["quality"] = quality
            if is_gpt_image and background != "auto":
                payload["background"] = background

            data = post_api_json(
                f"{self.base_url}/images/generations",
                provider="OpenAI",
                headers={**headers, "Content-Type": "application/json"},
                json_payload=payload,
                timeout=self.request_timeout,
                post_fn=requests.post,
            )

        items = data.get("data")
        if not isinstance(items, list) or not items or not isinstance(items[0], Mapping):
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "OpenAI"},
                fallback_message="OpenAI T2I did not return an image.",
                http_status=502,
            )

        first = items[0]
        if first.get("b64_json"):
            image_bytes = decode_base64_image(str(first["b64_json"]), provider="OpenAI")
        elif first.get("url"):
            image_bytes = download_image_bytes(
                str(first["url"]),
                provider="OpenAI",
                timeout=self.request_timeout,
                get_fn=requests.get,
            )
        else:
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "OpenAI"},
                fallback_message="OpenAI T2I did not return an image.",
                http_status=502,
            )

        return save_image_bytes(
            image_bytes,
            file_path,
            default_name="temp_t2i_openai.png",
            provider="OpenAI",
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
