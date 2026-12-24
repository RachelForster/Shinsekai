"""MiniMax cloud text-to-image and H3 image editing adapter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Optional

import requests

from ai.t2i.cloud_http import (
    clamp_seed,
    decode_base64_image,
    download_image_bytes,
    encode_reference_data_uri,
    log_provider_error,
    merge_negative_prompt,
    normalize_base_url,
    post_api_json,
    safe_log_token,
    save_image_bytes,
)
from core.adapters import builtin_adapter
from sdk.adapters.t2i import T2IAdapter
from sdk.exception.types import AppError

_DEFAULT_MINIMAX_URL = "https://api.minimaxi.com/v1"
_H3_AREAS = frozenset({"1K", "2K", "4K"})


def _is_h3_image_model(model: str) -> bool:
    """Return True for MiniMax H3 image models using ``/v1/images/*`` endpoints."""
    normalized = str(model or "").strip().lower()
    return normalized.startswith(("minimax-h3-image", "h3-image"))


def _coerce_status_code(raw_status: Any) -> int:
    if isinstance(raw_status, int) and not isinstance(raw_status, bool):
        return raw_status
    if isinstance(raw_status, str):
        cleaned = raw_status.strip()
        if cleaned.isdigit():
            return int(cleaned)
    return 0


def _collect_reference_paths(kwargs: Mapping[str, Any]) -> list[Any]:
    refs: list[Any] = []
    for key in ("reference_image_path", "last_reference_image_path"):
        value = kwargs.get(key)
        if value:
            refs.append(value)
    extra_refs = kwargs.get("reference_image_paths")
    if isinstance(extra_refs, (list, tuple)):
        for value in extra_refs:
            if value:
                refs.append(value)
    return refs


def _check_base_resp(data: Mapping[str, Any]) -> None:
    base_resp = data.get("base_resp")
    if not isinstance(base_resp, Mapping):
        return
    raw_status = base_resp.get("status_code")
    if raw_status in (None, 0):
        return
    safe_status = _coerce_status_code(raw_status)
    log_provider_error(
        "MiniMax",
        event="t2i.cloud.provider_status_error",
        provider_code=safe_log_token(raw_status),
        status_code=safe_status,
    )
    raise AppError(
        "t2i_request_failed",
        params={"provider": "MiniMax", "status": safe_status},
        fallback_message=f"MiniMax T2I request failed (status {safe_status}).",
        http_status=502,
    )


def _no_image_error() -> AppError:
    return AppError(
        "t2i_no_image_returned",
        params={"provider": "MiniMax"},
        fallback_message="MiniMax T2I did not return an image.",
        http_status=502,
    )


@builtin_adapter("minimax", label="MiniMax Image", order=70)
class MiniMaxImageT2IAdapter(T2IAdapter):
    """Adapter for MiniMax legacy ``/v1/image_generation`` and H3 ``/v1/images/*`` APIs."""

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
                "choices": [
                    "auto",
                    "1:1",
                    "16:9",
                    "4:3",
                    "3:2",
                    "2:3",
                    "3:4",
                    "9:16",
                    "21:9",
                ],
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
        image_size: str = "auto",
        response_format: str = "url",
        prompt_optimizer: bool = False,
        request_timeout: float = 180,
        reuse_llm_key: bool = True,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_base_url(
            base_url,
            _DEFAULT_MINIMAX_URL,
            strip_suffixes=(
                "/image_generation",
                "/images/generations",
                "/images/edits",
            ),
        )
        self.model = str(model or "image-01").strip() or "image-01"
        self.aspect_ratio = str(aspect_ratio or "1:1").strip() or "1:1"
        self.image_size = str(image_size or "auto").strip() or "auto"
        normalized_format = str(response_format or "").strip().lower()
        self.response_format = (
            "base64" if normalized_format in {"base64", "b64_json"} else "url"
        )
        self.prompt_optimizer = bool(prompt_optimizer)
        self.request_timeout = max(10.0, float(request_timeout))
        self.reuse_llm_key = bool(reuse_llm_key)

    def _resolve_image_bytes(self, *, b64_raw: Any = None, url_raw: Any = None) -> bytes:
        if b64_raw:
            return decode_base64_image(str(b64_raw), provider="MiniMax")
        if url_raw:
            return download_image_bytes(
                str(url_raw),
                provider="MiniMax",
                timeout=self.request_timeout,
                get_fn=requests.get,
            )
        raise _no_image_error()

    def _post_json(self, endpoint: str, payload: dict[str, Any]) -> dict[str, Any]:
        data = post_api_json(
            endpoint,
            provider="MiniMax",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            json_payload=payload,
            timeout=self.request_timeout,
            post_fn=requests.post,
        )
        _check_base_resp(data)
        return data

    def _generate_h3_image(
        self,
        *,
        model: str,
        full_prompt: str,
        aspect_ratio: str,
        kwargs: Mapping[str, Any],
    ) -> bytes:
        ref_paths = _collect_reference_paths(kwargs)
        endpoint = (
            f"{self.base_url}/images/edits"
            if ref_paths
            else f"{self.base_url}/images/generations"
        )
        payload: dict[str, Any] = {
            "model": model,
            "prompt": full_prompt,
            "n": 1,
            "response_format": "b64_json" if self.response_format == "base64" else "url",
        }
        if ref_paths:
            payload["images"] = [
                {"image_url": encode_reference_data_uri(ref)} for ref in ref_paths
            ]

        explicit_size = str(kwargs.get("size") or "").strip()
        if explicit_size and explicit_size.lower() != "auto":
            payload["size"] = explicit_size
        else:
            if aspect_ratio and aspect_ratio.lower() != "auto":
                payload["aspect_ratio"] = aspect_ratio
            area = str(
                kwargs.get("area") or kwargs.get("image_size") or self.image_size or ""
            ).strip().upper()
            if area in _H3_AREAS:
                payload["area"] = area

        data = self._post_json(endpoint, payload)
        items = data.get("data")
        if not isinstance(items, list) or not items or not isinstance(items[0], Mapping):
            raise _no_image_error()

        first = items[0]
        item_error = first.get("error")
        if isinstance(item_error, Mapping):
            raw_code = item_error.get("code")
            safe_status = _coerce_status_code(raw_code)
            log_provider_error(
                "MiniMax",
                event="t2i.cloud.provider_status_error",
                provider_code=safe_log_token(raw_code),
                status_code=safe_status,
            )
            raise AppError(
                "t2i_request_failed",
                params={"provider": "MiniMax", "status": safe_status},
                fallback_message=f"MiniMax T2I request failed (status {safe_status}).",
                http_status=502,
            )

        return self._resolve_image_bytes(
            b64_raw=first.get("b64_json"),
            url_raw=first.get("url"),
        )

    def _generate_legacy_image(
        self,
        *,
        model: str,
        full_prompt: str,
        aspect_ratio: str,
        kwargs: Mapping[str, Any],
    ) -> bytes:
        legacy_ratio = "1:1" if aspect_ratio.lower() == "auto" else aspect_ratio
        payload: dict[str, Any] = {
            "model": model,
            "prompt": full_prompt,
            "aspect_ratio": legacy_ratio,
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

        data = self._post_json(f"{self.base_url}/image_generation", payload)
        inner = data.get("data")
        if not isinstance(inner, Mapping):
            raise _no_image_error()

        image_b64_list = inner.get("image_base64") or []
        image_urls = inner.get("image_urls") or []
        return self._resolve_image_bytes(
            b64_raw=(
                image_b64_list[0]
                if isinstance(image_b64_list, list) and image_b64_list
                else None
            ),
            url_raw=(
                image_urls[0] if isinstance(image_urls, list) and image_urls else None
            ),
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
                params={"provider": "MiniMax"},
                fallback_message="MiniMax T2I API Key is not configured.",
                http_status=400,
            )

        model = str(kwargs.get("model") or self.model).strip() or self.model
        aspect_ratio = (
            str(kwargs.get("aspect_ratio") or self.aspect_ratio).strip()
            or self.aspect_ratio
        )
        full_prompt = merge_negative_prompt(prompt, kwargs.get("negative_prompt"))

        if _is_h3_image_model(model):
            image_bytes = self._generate_h3_image(
                model=model,
                full_prompt=full_prompt,
                aspect_ratio=aspect_ratio,
                kwargs=kwargs,
            )
        else:
            image_bytes = self._generate_legacy_image(
                model=model,
                full_prompt=full_prompt,
                aspect_ratio=aspect_ratio,
                kwargs=kwargs,
            )

        return save_image_bytes(
            image_bytes,
            file_path,
            default_name="temp_t2i_minimax.png",
            provider="MiniMax",
        )

    def switch_model(self, model_info: dict[str, Any]) -> None:
        new_model = str(
            model_info.get("model") or model_info.get("model_name") or ""
        ).strip()
        if new_model:
            self.model = new_model
