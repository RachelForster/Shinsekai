"""SiliconFlow cloud text-to-image and image-editing adapter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Optional

import requests

from ai.t2i.cloud_http import (
    clamp_seed,
    decode_base64_image,
    download_image_bytes,
    encode_reference_data_uri,
    normalize_base_url,
    post_api_json,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter
from sdk.exception.types import AppError

_DEFAULT_SILICONFLOW_URL = "https://api.siliconflow.cn/v1"


@builtin_adapter("siliconflow", label="SiliconFlow", order=50)
class SiliconFlowT2IAdapter(T2IAdapter):
    """Adapter for SiliconFlow ``/v1/images/generations`` (Qwen-Image, Kolors, FLUX)."""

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
                "default": _DEFAULT_SILICONFLOW_URL,
                "label": "API Base URL",
                "labelKey": "api.t2i.extra.baseUrl",
            },
            "model": {
                "type": "str",
                "default": "Qwen/Qwen-Image",
                "label": "Model",
                "labelKey": "api.t2i.extra.model",
            },
            "edit_model": {
                "type": "str",
                "default": "Qwen/Qwen-Image-Edit-2509",
                "label": "Reference Edit Model",
                "labelKey": "api.t2i.extra.editModel",
            },
            "image_size": {
                "type": "str",
                "default": "1024x1024",
                "choices": [
                    "1024x1024",
                    "960x1280",
                    "768x1024",
                    "720x1280",
                    "1280x720",
                    "1328x1328",
                    "1140x1472",
                    "1472x1140",
                    "928x1664",
                    "1664x928",
                ],
                "label": "Image Size",
                "labelKey": "api.t2i.extra.size",
            },
            "num_inference_steps": {
                "type": "int",
                "default": 20,
                "min": 1,
                "max": 100,
                "label": "Inference Steps",
                "labelKey": "api.t2i.extra.steps",
            },
            "guidance_scale": {
                "type": "float",
                "default": 7.5,
                "min": 0,
                "max": 20,
                "step": 0.5,
                "label": "Guidance Scale",
                "labelKey": "api.t2i.extra.guidanceScale",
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
        base_url: str = _DEFAULT_SILICONFLOW_URL,
        model: str = "Qwen/Qwen-Image",
        edit_model: str = "Qwen/Qwen-Image-Edit-2509",
        image_size: str = "1024x1024",
        num_inference_steps: int = 20,
        guidance_scale: float = 7.5,
        request_timeout: float = 180,
        reuse_llm_key: bool = True,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_base_url(
            base_url,
            _DEFAULT_SILICONFLOW_URL,
            strip_suffixes=("/images/generations",),
        )
        self.model = str(model or "Qwen/Qwen-Image").strip() or "Qwen/Qwen-Image"
        self.edit_model = str(edit_model or "").strip()
        self.image_size = str(image_size or "1024x1024").strip() or "1024x1024"
        self.num_inference_steps = max(1, int(num_inference_steps))
        self.guidance_scale = max(0.0, float(guidance_scale))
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
                params={"provider": "SiliconFlow"},
                fallback_message="SiliconFlow T2I API Key is not configured.",
                http_status=400,
            )

        ref_path = kwargs.get("reference_image_path")
        last_ref_path = kwargs.get("last_reference_image_path")
        effective_model = str(kwargs.get("model") or self.model).strip() or self.model
        if ref_path and "edit" not in effective_model.lower() and self.edit_model:
            effective_model = self.edit_model

        is_edit_model = "edit" in effective_model.lower()
        payload: dict[str, Any] = {
            "model": effective_model,
            "prompt": prompt,
            "num_inference_steps": int(
                kwargs.get("num_inference_steps") or self.num_inference_steps
            ),
        }

        neg = str(kwargs.get("negative_prompt") or "").strip()
        if neg:
            payload["negative_prompt"] = neg

        seed = clamp_seed(kwargs.get("seed"), max_value=9_999_999_999)
        if seed is not None:
            payload["seed"] = seed

        if not is_edit_model:
            payload["image_size"] = (
                str(kwargs.get("image_size") or self.image_size).strip()
                or self.image_size
            )
            payload["batch_size"] = 1
            if "schnell" not in effective_model.lower() and self.guidance_scale > 0:
                payload["guidance_scale"] = self.guidance_scale

        if ref_path:
            payload["image"] = encode_reference_data_uri(ref_path)
        if last_ref_path:
            payload["image2"] = encode_reference_data_uri(last_ref_path)

        data = post_api_json(
            f"{self.base_url}/images/generations",
            provider="SiliconFlow",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            json_payload=payload,
            timeout=self.request_timeout,
            post_fn=requests.post,
        )
        items = data.get("images") or data.get("data")
        if not isinstance(items, list) or not items or not isinstance(items[0], Mapping):
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "SiliconFlow"},
                fallback_message="SiliconFlow T2I did not return an image.",
                http_status=502,
            )

        first = items[0]
        if first.get("b64_json"):
            image_bytes = decode_base64_image(
                str(first["b64_json"]), provider="SiliconFlow"
            )
        elif first.get("url"):
            image_bytes = download_image_bytes(
                str(first["url"]),
                provider="SiliconFlow",
                timeout=self.request_timeout,
                get_fn=requests.get,
            )
        else:
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "SiliconFlow"},
                fallback_message="SiliconFlow T2I did not return an image.",
                http_status=502,
            )

        return save_image_bytes(
            image_bytes,
            file_path,
            default_name="temp_t2i_siliconflow.png",
            provider="SiliconFlow",
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
