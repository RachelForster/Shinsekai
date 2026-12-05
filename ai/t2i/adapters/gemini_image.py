"""Google Gemini native multimodal and Imagen text-to-image adapter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Optional

import requests

from ai.t2i.cloud_http import (
    decode_base64_image,
    encode_reference_image,
    merge_negative_prompt,
    normalize_base_url,
    post_api_json,
    safe_log_token,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)
_DEFAULT_GEMINI_URL = "https://generativelanguage.googleapis.com"


def _normalize_gemini_api_root(base_url: str) -> str:
    root = normalize_base_url(
        base_url,
        _DEFAULT_GEMINI_URL,
        strip_suffixes=("/openai",),
    )
    lowered = root.lower()
    if lowered.endswith(("/v1", "/v1beta")):
        return root
    return f"{root}/v1beta"


@builtin_adapter("gemini", label="Google Gemini", order=40)
class GeminiImageT2IAdapter(T2IAdapter):
    """Adapter for Gemini ``generateContent`` image generation/editing and Imagen ``predict``."""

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
                "label": "Reuse LLM API Key",
                "labelKey": "api.t2i.extra.reuseLlmKey",
            },
            "base_url": {
                "type": "str",
                "default": _DEFAULT_GEMINI_URL,
                "label": "API Base URL",
                "labelKey": "api.t2i.extra.baseUrl",
            },
            "model": {
                "type": "str",
                "default": "gemini-2.5-flash-image",
                "label": "Model",
                "labelKey": "api.t2i.extra.model",
            },
            "aspect_ratio": {
                "type": "str",
                "default": "auto",
                "choices": ["auto", "1:1", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"],
                "label": "Aspect Ratio",
                "labelKey": "api.t2i.extra.aspectRatio",
            },
            "image_size": {
                "type": "str",
                "default": "auto",
                "choices": ["auto", "1K", "2K", "4K"],
                "label": "Output Resolution",
                "labelKey": "api.t2i.extra.imageSize",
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
        base_url: str = _DEFAULT_GEMINI_URL,
        model: str = "gemini-2.5-flash-image",
        aspect_ratio: str = "auto",
        image_size: str = "auto",
        request_timeout: float = 180,
        reuse_llm_key: bool = True,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = _normalize_gemini_api_root(base_url)
        self.model = str(model or "gemini-2.5-flash-image").strip() or "gemini-2.5-flash-image"
        self.aspect_ratio = str(aspect_ratio or "auto").strip() or "auto"
        self.image_size = str(image_size or "auto").strip() or "auto"
        self.request_timeout = max(10.0, float(request_timeout))
        self.reuse_llm_key = bool(reuse_llm_key)

    def _generate_imagen(
        self,
        model: str,
        prompt: str,
        aspect_ratio: str,
        ref_paths: list[str],
    ) -> bytes:
        if ref_paths:
            raise AppError(
                "t2i_imagen_no_reference",
                fallback_message=(
                    "Imagen models do not support reference images; switch to a Gemini image model."
                ),
                http_status=400,
            )
        parameters: dict[str, Any] = {"sampleCount": 1}
        if aspect_ratio != "auto":
            parameters["aspectRatio"] = aspect_ratio
        data = post_api_json(
            f"{self.base_url}/models/{model}:predict",
            provider="Google Imagen",
            headers={
                "x-goog-api-key": self.api_key,
                "Content-Type": "application/json",
            },
            json_payload={
                "instances": [{"prompt": prompt}],
                "parameters": parameters,
            },
            timeout=self.request_timeout,
            post_fn=requests.post,
        )
        predictions = data.get("predictions")
        if (
            not isinstance(predictions, list)
            or not predictions
            or not isinstance(predictions[0], Mapping)
            or not predictions[0].get("bytesBase64Encoded")
        ):
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "Google Imagen"},
                fallback_message="Google Imagen did not return an image.",
                http_status=502,
            )
        return decode_base64_image(
            str(predictions[0]["bytesBase64Encoded"]), provider="Google Imagen"
        )

    def _generate_gemini(
        self,
        model: str,
        prompt: str,
        aspect_ratio: str,
        image_size: str,
        ref_paths: list[str],
    ) -> bytes:
        parts: list[dict[str, Any]] = [{"text": prompt}]
        for ref in ref_paths:
            mime, b64, _ = encode_reference_image(ref)
            parts.append({"inlineData": {"mimeType": mime, "data": b64}})

        generation_config: dict[str, Any] = {"responseModalities": ["TEXT", "IMAGE"]}
        image_config: dict[str, Any] = {}
        if aspect_ratio != "auto":
            image_config["aspectRatio"] = aspect_ratio
        if image_size != "auto":
            image_config["imageSize"] = image_size
        if image_config:
            generation_config["imageConfig"] = image_config

        data = post_api_json(
            f"{self.base_url}/models/{model}:generateContent",
            provider="Google Gemini",
            headers={
                "x-goog-api-key": self.api_key,
                "Content-Type": "application/json",
            },
            json_payload={
                "contents": [{"parts": parts}],
                "generationConfig": generation_config,
            },
            timeout=self.request_timeout,
            post_fn=requests.post,
        )
        candidates = data.get("candidates")
        if not isinstance(candidates, list):
            raise AppError(
                "t2i_no_image_returned",
                params={"provider": "Google Gemini"},
                fallback_message="Google Gemini did not return an image.",
                http_status=502,
            )

        finish_reasons: list[str] = []
        for candidate in candidates:
            if not isinstance(candidate, Mapping):
                continue
            reason = safe_log_token(candidate.get("finishReason"))
            if reason:
                finish_reasons.append(reason)
            content = candidate.get("content")
            if not isinstance(content, Mapping):
                continue
            cand_parts = content.get("parts")
            if not isinstance(cand_parts, list):
                continue
            for part in cand_parts:
                if not isinstance(part, Mapping):
                    continue
                inline = part.get("inlineData") or part.get("inline_data")
                if isinstance(inline, Mapping) and inline.get("data"):
                    return decode_base64_image(
                        str(inline["data"]), provider="Google Gemini"
                    )

        logger.warning(
            "Google Gemini response did not contain an image (finishReasons=%s)",
            ",".join(finish_reasons) or "-",
            extra={
                "event": "t2i.cloud.no_image_returned",
                "provider": "Google Gemini",
                "finish_reasons": finish_reasons,
            },
        )
        raise AppError(
            "t2i_no_image_returned",
            params={"provider": "Google Gemini"},
            fallback_message="Google Gemini did not return an image.",
            http_status=502,
        )

    def generate_image(
        self,
        prompt: str,
        file_path: Optional[str] = None,
        **kwargs: Any,
    ) -> Optional[str]:
        if not self.api_key:
            raise AppError(
                "t2i_api_key_required",
                params={"provider": "Google Gemini"},
                fallback_message="Google Gemini T2I API Key is not configured.",
                http_status=400,
            )

        model = str(kwargs.get("model") or self.model).strip() or self.model
        aspect_ratio = (
            str(kwargs.get("aspect_ratio") or self.aspect_ratio).strip()
            or self.aspect_ratio
        )
        image_size = (
            str(kwargs.get("image_size") or self.image_size).strip() or self.image_size
        )
        full_prompt = merge_negative_prompt(prompt, kwargs.get("negative_prompt"))
        ref_paths = [
            str(path)
            for path in (
                kwargs.get("reference_image_path"),
                kwargs.get("last_reference_image_path"),
            )
            if path
        ]

        if model.lower().startswith("imagen-"):
            image_bytes = self._generate_imagen(
                model, full_prompt, aspect_ratio, ref_paths
            )
        else:
            image_bytes = self._generate_gemini(
                model, full_prompt, aspect_ratio, image_size, ref_paths
            )

        return save_image_bytes(
            image_bytes,
            file_path,
            default_name="temp_t2i_gemini.png",
            provider="Google Gemini",
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
