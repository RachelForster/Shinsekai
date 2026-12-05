"""MiniMax cloud text-to-image adapter."""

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
    parse_api_json_response,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter

_DEFAULT_MINIMAX_URL = "https://api.minimaxi.com/v1"


@builtin_adapter("minimax", label="MiniMax Image", order=70)
class MiniMaxImageT2IAdapter(T2IAdapter):
    """Adapter for MiniMax ``/v1/image_generation`` API."""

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
            "base_url": {
                "type": "str",
                "default": _DEFAULT_MINIMAX_URL,
                "label": "API Base URL",
                "labelKey": "api.t2i.extra.baseUrl",
            },
            "model": {
                "type": "str",
                "default": "image-01",
                "label": "Model",
                "labelKey": "api.t2i.extra.model",
            },
            "aspect_ratio": {
                "type": "str",
                "default": "1:1",
                "choices": ["1:1", "16:9", "4:3", "3:2", "2:3", "3:4", "9:16", "21:9"],
                "label": "Aspect Ratio",
                "labelKey": "api.t2i.extra.aspectRatio",
            },
            "response_format": {
                "type": "str",
                "default": "url",
                "choices": ["url", "base64"],
                "label": "Response Format",
                "labelKey": "api.t2i.extra.responseFormat",
            },
            "prompt_optimizer": {
                "type": "bool",
                "default": False,
                "label": "Prompt Optimizer",
                "labelKey": "api.t2i.extra.promptOptimizer",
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
        base_url: str = _DEFAULT_MINIMAX_URL,
        model: str = "image-01",
        aspect_ratio: str = "1:1",
        response_format: str = "url",
        prompt_optimizer: bool = False,
        request_timeout: float = 180,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_base_url(
            base_url,
            _DEFAULT_MINIMAX_URL,
            strip_suffixes=("/image_generation",),
        )
        self.model = str(model or "image-01").strip() or "image-01"
        self.aspect_ratio = str(aspect_ratio or "1:1").strip() or "1:1"
        self.response_format = (
            "base64"
            if str(response_format or "").strip().lower() == "base64"
            else "url"
        )
        self.prompt_optimizer = bool(prompt_optimizer)
        self.request_timeout = max(10.0, float(request_timeout))

    def generate_image(
        self,
        prompt: str,
        file_path: Optional[str] = None,
        **kwargs: Any,
    ) -> Optional[str]:
        if not self.api_key:
            raise ValueError("MiniMax T2I API Key cannot be empty.")

        model = str(kwargs.get("model") or self.model).strip() or self.model
        aspect_ratio = (
            str(kwargs.get("aspect_ratio") or self.aspect_ratio).strip()
            or self.aspect_ratio
        )
        full_prompt = merge_negative_prompt(prompt, kwargs.get("negative_prompt"))

        payload: dict[str, Any] = {
            "model": model,
            "prompt": full_prompt,
            "aspect_ratio": aspect_ratio,
            "response_format": self.response_format,
            "n": 1,
            "prompt_optimizer": self.prompt_optimizer,
        }
        seed = clamp_seed(kwargs.get("seed"), max_value=2_147_483_647)
        if seed is not None:
            payload["seed"] = seed

        ref_path = kwargs.get("reference_image_path")
        if ref_path:
            payload["subject_reference"] = [
                {
                    "type": "character",
                    "image_file": encode_reference_data_uri(ref_path),
                }
            ]

        response = requests.post(
            f"{self.base_url}/image_generation",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=self.request_timeout,
        )
        data = parse_api_json_response(response, "MiniMax")

        base_resp = data.get("base_resp")
        if isinstance(base_resp, Mapping):
            status_code = base_resp.get("status_code")
            if status_code not in (None, 0):
                status_msg = str(base_resp.get("status_msg") or "Unknown error").strip()
                raise RuntimeError(
                    f"MiniMax T2I request failed (status {status_code}): {status_msg}"
                )

        inner = data.get("data")
        if not isinstance(inner, Mapping):
            raise RuntimeError("MiniMax T2I response did not contain data payload.")

        image_b64_list = inner.get("image_base64") or []
        image_urls = inner.get("image_urls") or []
        if isinstance(image_b64_list, list) and image_b64_list and image_b64_list[0]:
            image_bytes = decode_base64_image(str(image_b64_list[0]))
        elif isinstance(image_urls, list) and image_urls and image_urls[0]:
            image_bytes = download_image_bytes(
                str(image_urls[0]),
                timeout=self.request_timeout,
                get_fn=requests.get,
            )
        else:
            raise RuntimeError(
                "MiniMax T2I response did not contain image data or URL."
            )

        return save_image_bytes(
            image_bytes, file_path, default_name="temp_t2i_minimax.png"
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
