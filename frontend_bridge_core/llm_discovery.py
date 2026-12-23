from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from application.model_providers.catalog import (
    claude_messages_endpoint_url,
    claude_models_endpoint_url,
)
from application.runtime.state import BridgeState
from config.providers.llm import DASHSCOPE_PROVIDER_KEYWORDS, llm_provider_requires_api_key
from .i18n_helpers import bridge_error, bridge_tr
from .security import host_matches, validated_http_url

_MODEL_REQUEST_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Shinsekai/1.0"
)
_IMAGE_ONLY_MODEL_MARKERS = (
    "dall-e",
    "dalle",
    "flux",
    "gpt-image",
    "imagen",
    "midjourney",
    "qwen-image",
    "sdxl",
    "stable-diffusion",
)


class LlmModelDiscoveryHttpError(RuntimeError):
    def __init__(self, status_code: int, url: str, detail: str) -> None:
        self.status_code = status_code
        self.url = url
        message = detail.strip() or f"HTTP {status_code}"
        super().__init__(message)


class LlmModelDiscoveryConnectionError(RuntimeError):
    def __init__(self, url: str, detail: str) -> None:
        self.url = url
        super().__init__(detail.strip() or "connection failed")


def _llm_model_provider_kind(provider: str, base_url: str) -> str:
    low_provider = provider.strip().lower()
    if "gemini" in low_provider or _base_url_host_matches(base_url, {"generativelanguage.googleapis.com"}):
        return "gemini"
    if "deepseek" in low_provider or _base_url_host_matches(base_url, {"api.deepseek.com"}):
        return "deepseek"
    if low_provider == "claude" or "claude" in low_provider or _base_url_host_matches(base_url, {"anthropic.com"}):
        return "anthropic"
    if _base_url_host_matches(base_url, {"dashscope.aliyuncs.com"}) or any(
        token in low_provider for token in DASHSCOPE_PROVIDER_KEYWORDS
    ):
        return "dashscope"
    return "openai_compatible"


def _base_url_host_matches(base_url: str, allowed_hosts: set[str]) -> bool:
    try:
        parsed = urllib.parse.urlsplit(str(base_url or "").strip())
    except ValueError:
        return False
    return parsed.hostname is not None and host_matches(parsed.hostname, allowed_hosts)


def _openai_models_endpoint(base_url: str, state: BridgeState | None = None) -> str:
    base = base_url.strip().rstrip("/")
    if not base:
        raise bridge_error(ValueError, state, "llm_base_and_key_required")
    if base.lower().endswith("/models"):
        return _validated_llm_endpoint(base)
    return _validated_llm_endpoint(f"{base}/models")


def _validated_llm_endpoint(endpoint: str) -> str:
    return validated_http_url(
        endpoint,
        allow_localhost=True,
        allow_private_hosts=True,
        field="LLM endpoint",
    )


def _llm_models_endpoint(
    provider: str,
    base_url: str,
    api_key: str,
    state: BridgeState | None = None,
) -> str:
    kind = _llm_model_provider_kind(provider, base_url)
    base = base_url.strip().rstrip("/")
    if kind == "anthropic":
        return _validated_llm_endpoint(claude_models_endpoint_url(base))
    if kind == "gemini" and _base_url_host_matches(base, {"generativelanguage.googleapis.com"}):
        marker_ix = base.lower().rfind("/openai")
        if marker_ix >= 0:
            base = base[:marker_ix]
        if not base.lower().endswith("/v1beta"):
            base = "https://generativelanguage.googleapis.com/v1beta"
        return _validated_llm_endpoint(f"{base}/models?{urllib.parse.urlencode({'key': api_key.strip()})}")
    if kind == "deepseek" and _base_url_host_matches(base, {"api.deepseek.com"}) and base.lower().endswith("/v1"):
        base = base[:-3]
    if kind == "dashscope":
        low_base = base.lower()
        query = urllib.parse.urlencode(
            {"page_no": 1, "page_size": 100, "version": "v1.0", "model_source": "base"}
        )
        if low_base.endswith("/compatible-mode/v1"):
            base = base[: -len("/compatible-mode/v1")] + "/api/v1"
        if base.lower().endswith("/api/v1"):
            return _validated_llm_endpoint(f"{base}/deployments/models?{query}")
    return _openai_models_endpoint(base, state)


def _openai_chat_endpoint(base_url: str, state: BridgeState | None = None) -> str:
    base = base_url.strip().rstrip("/")
    if not base:
        raise bridge_error(ValueError, state, "llm_base_and_key_required")
    if base.lower().endswith("/chat/completions"):
        return _validated_llm_endpoint(base)
    return _validated_llm_endpoint(f"{base}/chat/completions")


def _anthropic_messages_endpoint(base_url: str) -> str:
    return _validated_llm_endpoint(claude_messages_endpoint_url(base_url))


def _llm_model_request_headers(
    provider: str,
    base_url: str,
    api_key: str,
    state: BridgeState | None = None,
) -> dict[str, str]:
    key = api_key.strip()
    if not key and llm_provider_requires_api_key(provider):
        raise bridge_error(ValueError, state, "llm_base_and_key_required")
    headers = {
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
        "Pragma": "no-cache",
        "User-Agent": _MODEL_REQUEST_USER_AGENT,
    }
    kind = _llm_model_provider_kind(provider, base_url)
    if kind == "gemini" and _base_url_host_matches(base_url, {"generativelanguage.googleapis.com"}):
        return headers
    if kind == "anthropic":
        if key:
            headers["x-api-key"] = key
        headers["anthropic-version"] = "2023-06-01"
        headers["Content-Type"] = "application/json"
        return headers
    if key:
        headers["Authorization"] = f"Bearer {key}"
    if kind == "dashscope":
        headers["Content-Type"] = "application/json"
    return headers


def _llm_chat_request_headers(
    provider: str,
    base_url: str,
    api_key: str,
    state: BridgeState | None = None,
) -> dict[str, str]:
    headers = _llm_model_request_headers(provider, base_url, api_key, state)
    kind = _llm_model_provider_kind(provider, base_url)
    key = api_key.strip()
    if kind == "gemini" and key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _request_json(endpoint: str, headers: dict[str, str], payload: dict[str, Any], *, timeout: int = 20) -> Any:
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={**headers, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            text = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace").strip()
        raise LlmModelDiscoveryHttpError(exc.code, endpoint, detail or str(exc.reason or exc)) from exc
    except urllib.error.URLError as exc:
        raise LlmModelDiscoveryConnectionError(endpoint, str(exc.reason or exc)) from exc
    if not text.strip():
        return {}
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid JSON response: {exc}") from exc


_PROBE_COMPLETION_TOKENS_INITIAL = 16
_PROBE_COMPLETION_TOKENS_STEP = 64
_PROBE_COMPLETION_TOKENS_MAX = 256
_MIN_TOKEN_STRICT_RE = re.compile(r"(?:greater\s+than|more\s+than|>)\s*(\d+)")
_MIN_TOKEN_INCLUSIVE_RE = re.compile(
    r"(?:at\s+least|greater\s+than\s+or\s+equal\s+to|minimum(?:\s+is|\s+of)?|>=)\s*(\d+)"
)


def _uses_max_completion_tokens(model: str) -> bool:
    normalized = model.strip().rsplit("/", 1)[-1].lower()
    if not normalized:
        return False
    if normalized.startswith("gpt-5"):
        return True
    return any(
        normalized == prefix or normalized.startswith(f"{prefix}-")
        for prefix in ("o1", "o3", "o4")
    )


def _next_bounded_completion_tokens(err_low: str, current_cap: int) -> int | None:
    if current_cap >= _PROBE_COMPLETION_TOKENS_MAX:
        return None
    target: int | None = None
    match_inc = _MIN_TOKEN_INCLUSIVE_RE.search(err_low)
    if match_inc:
        target = int(match_inc.group(1))
    else:
        match_strict = _MIN_TOKEN_STRICT_RE.search(err_low)
        if match_strict:
            target = int(match_strict.group(1)) + 1
    if target is not None:
        if target <= current_cap or target > _PROBE_COMPLETION_TOKENS_MAX:
            return None
        return target
    if any(
        marker in err_low
        for marker in ("too small", "minimum", "at least", "greater than", "must be >")
    ):
        next_cap = min(_PROBE_COMPLETION_TOKENS_MAX, max(current_cap * 4, _PROBE_COMPLETION_TOKENS_STEP))
        return next_cap if next_cap > current_cap else None
    return None


def _is_unsupported_param_error(err_low: str) -> bool:
    return any(
        marker in err_low
        for marker in (
            "unsupported",
            "unrecognized",
            "unknown",
            "not supported",
            "not allowed",
            "extra_forbidden",
            "invalid parameter",
        )
    )


def _test_llm_connection(
    payload: dict[str, Any],
    state: BridgeState | None = None,
) -> dict[str, str]:
    provider = str(payload.get("provider") or "").strip()
    base_url = str(payload.get("baseUrl") or "").strip()
    api_key = str(payload.get("apiKey") or "").strip()
    model = str(payload.get("model") or "").strip()
    if not base_url or (llm_provider_requires_api_key(provider) and not api_key):
        raise bridge_error(ValueError, state, "llm_base_and_key_required")
    if not model:
        raise bridge_error(ValueError, state, "llm_model_required")

    kind = _llm_model_provider_kind(provider, base_url)
    if kind == "anthropic":
        endpoint = _anthropic_messages_endpoint(base_url)
        headers = _llm_model_request_headers(provider, base_url, api_key, state)
        _request_json(
            endpoint,
            headers,
            {
                "max_tokens": 1,
                "messages": [{"role": "user", "content": "ping"}],
                "model": model,
            },
        )
        return {"message": bridge_tr(state, "config.llm_connection_ok")}

    endpoint = _openai_chat_endpoint(base_url, state)
    headers = _llm_chat_request_headers(provider, base_url, api_key, state)
    base_body: dict[str, Any] = {
        "messages": [{"role": "user", "content": "ping"}],
        "model": model,
        "stream": False,
    }
    if _uses_max_completion_tokens(model):
        token_param = "max_completion_tokens"
        token_cap = _PROBE_COMPLETION_TOKENS_INITIAL
    else:
        token_param = "max_tokens"
        token_cap = 1
    tried_params: set[str] = {token_param}

    while True:
        body: dict[str, Any] = {**base_body, token_param: token_cap}
        try:
            _request_json(endpoint, headers, body)
            return {"message": bridge_tr(state, "config.llm_connection_ok")}
        except LlmModelDiscoveryHttpError as exc:
            if exc.status_code != 400:
                raise
            err_low = str(exc).lower()
            if (
                token_param == "max_tokens"
                and "max_completion_tokens" not in tried_params
                and ("max_completion_tokens" in err_low or "max_tokens" in err_low)
            ):
                token_param = "max_completion_tokens"
                token_cap = _PROBE_COMPLETION_TOKENS_INITIAL
                tried_params.add(token_param)
                continue
            if token_param == "max_completion_tokens" and "max_completion_tokens" in err_low:
                next_cap = _next_bounded_completion_tokens(err_low, token_cap)
                if next_cap is not None:
                    token_cap = next_cap
                    continue
                if "max_tokens" not in tried_params and _is_unsupported_param_error(err_low):
                    token_param = "max_tokens"
                    token_cap = 1
                    tried_params.add(token_param)
                    continue
            raise


def _iter_llm_model_items(payload: Any):
    if isinstance(payload, list):
        yield from payload
        return
    if not isinstance(payload, dict):
        return
    for key in ("data", "models", "items", "deployments"):
        raw = payload.get(key)
        if isinstance(raw, list):
            yield from raw
        elif isinstance(raw, dict):
            yield from _iter_llm_model_items(raw)
    for key in ("output", "result"):
        raw = payload.get(key)
        if isinstance(raw, (dict, list)):
            yield from _iter_llm_model_items(raw)


def _llm_model_id_is_image_only(model_id: str) -> bool:
    low = model_id.strip().removeprefix("models/").lower()
    if any(marker in low for marker in _IMAGE_ONLY_MODEL_MARKERS):
        return True
    parts = [part for part in low.replace("_", "-").replace(".", "-").split("-") if part]
    return "image" in parts and (
        "generation" in parts or "preview" in parts or low.startswith("gemini-")
    )


def _llm_model_item_supports_chat(item: dict[str, Any]) -> bool:
    actions = item.get("supportedGenerationMethods") or item.get("supportedActions")
    if isinstance(actions, list):
        normalized = {str(action).strip().lower() for action in actions}
        return bool({"generatecontent", "chat.completions", "chat"} & normalized)
    endpoints = item.get("supported_endpoint_types") or item.get("supportedEndpointTypes")
    if isinstance(endpoints, list):
        normalized = {str(endpoint).strip().lower() for endpoint in endpoints}
        if any("chat" in endpoint or endpoint == "responses" for endpoint in normalized):
            return True
        if any("image" in endpoint for endpoint in normalized):
            return False
    return True


def _modalities_to_tags(input_modalities: Any, output_modalities: Any) -> list[str]:
    def _as_set(raw: Any) -> set[str]:
        if isinstance(raw, list):
            return {str(item).strip().lower() for item in raw if str(item).strip()}
        if isinstance(raw, str) and raw.strip():
            return {
                part.strip().lower()
                for part in raw.replace("+", ",").replace("->", ",").split(",")
                if part.strip()
            }
        return set()

    inputs = _as_set(input_modalities)
    outputs = _as_set(output_modalities)
    tags: list[str] = []
    if "text" in outputs or "text" in inputs or not outputs:
        tags.append("text")
    if "image" in inputs:
        tags.append("vision")
    if "file" in inputs:
        tags.append("file")
    if "audio" in inputs:
        tags.append("audio")
    if "video" in inputs:
        tags.append("video")
    if "image" in outputs:
        tags.append("image_out")
    out: list[str] = []
    for tag in tags or ["unknown"]:
        if tag not in out:
            out.append(tag)
    return out


def _llm_model_option_from_item(item: Any) -> dict[str, Any] | None:
    if isinstance(item, str):
        model_id = item.strip()
        if not model_id or _llm_model_id_is_image_only(model_id):
            return None
        return {"id": model_id, "tags": ["text"]}
    if not isinstance(item, dict) or not _llm_model_item_supports_chat(item):
        return None
    model_id = ""
    for key in ("id", "model", "model_id", "modelId", "model_name", "modelName", "name", "deployed_model", "base_model"):
        model_id = str(item.get(key) or "").strip()
        if model_id:
            break
    if model_id.startswith("models/"):
        model_id = model_id.split("/", 1)[1].strip()
    if not model_id or _llm_model_id_is_image_only(model_id):
        return None
    arch = item.get("architecture")
    arch = arch if isinstance(arch, dict) else {}
    tags = _modalities_to_tags(arch.get("input_modalities"), arch.get("output_modalities"))
    return {"id": model_id, "tags": tags}


def _fetch_llm_models(
    payload: dict[str, Any],
    state: BridgeState | None = None,
) -> list[dict[str, Any]]:
    provider = str(payload.get("provider") or "").strip()
    base_url = str(payload.get("baseUrl") or "").strip()
    api_key = str(payload.get("apiKey") or "").strip()
    if not base_url or (llm_provider_requires_api_key(provider) and not api_key):
        raise bridge_error(ValueError, state, "llm_base_and_key_required")
    endpoint = _llm_models_endpoint(provider, base_url, api_key, state)
    headers = _llm_model_request_headers(provider, base_url, api_key, state)
    request = urllib.request.Request(endpoint, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace").strip()
        raise LlmModelDiscoveryHttpError(exc.code, endpoint, detail or str(exc.reason or exc)) from exc
    except urllib.error.URLError as exc:
        raise LlmModelDiscoveryConnectionError(endpoint, str(exc.reason or exc)) from exc
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid JSON response: {exc}") from exc
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in _iter_llm_model_items(data):
        option = _llm_model_option_from_item(item)
        if option is None or option["id"] in seen:
            continue
        seen.add(option["id"])
        out.append(option)
    return out
