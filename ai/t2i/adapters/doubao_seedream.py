"""Volcengine Ark Doubao Seedream text-to-image adapter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Optional

import requests

from ai.t2i.cloud_http import (
    clamp_seed,
    decode_base64_image,
    download_image_bytes,
    encode_reference_data_uri,
    merge_negative_prompt,
    normalize_base_url,
    post_api_json,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter
from sdk.exception.types import AppError

_DEFAULT_ARK_URL = "https://ark.cn-beijing.volces.com/api/v3"


@builtin_adapter("doubao", label="Doubao Seedream", order=60)
class DoubaoSeedreamT2IAdapter(T2IAdapter):
    """Adapter for Volcengine Ark Doubao Seedream ``/api/v3/images/generations``."""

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
                "default": _DEFAULT_ARK_URL,
                "label": "API Base URL",
                "labelKey": "api.t2i.extra.baseUrl",
            },
            "model": {
                "type": "str",
                "default": "doubao-seedream-4-5-251128",
                "label": "Model",
                "labelKey": "api.t2i.extra.model",
            },
            "size": {
                "type": "str",
                "default": "2K",
                "choices": [
                    "1K",
                    "2K",
                    "4K",
                    "1024x1024",
                    "2048x2048",
                    "1728x2304",
                    "2304x1728",
                    "1440x2560",
                    "2560x1440",
                ],
                "label": "Image Size",
                "labelKey": "api.t2i.extra.size",
            },
            "watermark": {
                "type": "bool",
                "default": False,
                "label": "Watermark",
                "labelKey": "api.t2i.extra.watermark",
            },
            "response_format": {
                "type": "str",
                "default": "url",
                "choices": ["url", "b64_json"],
                "label": "Response Format",
                "labelKey": "api.t2i.extra.responseFormat",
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
        base_url: str = _DEFAULT_ARK_URL,
        model: str = "doubao-seedream-4-5-251128",
        size: str = "2K",
        watermark: bool = False,
        response_format: str = "url",
        request_timeout: float = 180,
        reuse_llm_key: bool = True,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_base_url(
            base_url,
            _DEFAULT_ARK_URL,
            strip_suffixes=("/images/generations",),
        )
        self.model = (
            str(model or "doubao-seedream-4-5-251128").strip()
            or "doubao-seedream-4-5-251128"
        )
        self.size = str(size or "2K").strip() or "2K"
        self.watermark = bool(watermark)
        self.response_format = (
            "b64_json"
            if str(response_format or "").strip().lower() == "b64_json"
            else "url"
        )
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
                params={"provider": "Doubao Seedream"},
                fallback_message="Doubao Seedream T2I API Key is not configured.",
                http_status=400,
            )

        model = str(kwargs.get("model") or self.model).strip() or self.model
        size = str(kwargs.get("size") or self.size).strip() or self.size
        full_prompt = merge_negative_prompt(prompt, kwargs.get("negative_prompt"))

        payload: dict[str, Any] = {
            "model": model,
            "prompt": full_prompt,
            "size": size,
            "response_format": self.response_format,
            "watermark": self.watermark,
        }
        seed = clamp_seed(kwargs.get("seed"), max_value=2_147_483_647)
        if seed is not None:
            payload["seed"] = seed

        ref_paths = [
            path
            for path in (
                kwargs.get("reference_image_path"),
                kwargs.get("last_reference_image_path"),
            )
            if path
        ]
        if ref_paths:
            payload["image"] = [encode_reference_data_uri(ref) for ref in ref_paths]

        data = post_api_json(
            f"{self.base_url}/images/generations",
            provider="Doubao Seedream",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            json_payload=payload,
            timeout=self.request_timeout,
            post_fn=requests.post,
        )
        items = data.get("data")
        if not isinstance(items, list) or not items or not isinstance(items[0], Mapping):
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "Doubao Seedream"},
                fallback_message="Doubao Seedream T2I did not return an image.",
                http_status=502,
            )

        first = items[0]
        if first.get("b64_json"):
            image_bytes = decode_base64_image(
                str(first["b64_json"]), provider="Doubao Seedream"
            )
        elif first.get("url"):
            image_bytes = download_image_bytes(
                str(first["url"]),
                provider="Doubao Seedream",
                timeout=self.request_timeout,
                get_fn=requests.get,
            )
        else:
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "Doubao Seedream"},
                fallback_message="Doubao Seedream T2I did not return an image.",
                http_status=502,
            )

        return save_image_bytes(
            image_bytes,
            file_path,
            default_name="temp_t2i_doubao.png",
            provider="Doubao Seedream",
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
