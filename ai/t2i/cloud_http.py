"""Shared HTTP transport, SSRF-safe download, and redacted error helpers for cloud T2I."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import re
from typing import Any
from urllib.parse import urlsplit

import requests

from ai.t2i.cloud_media import (
    clamp_seed,
    decode_base64_image,
    encode_reference_data_uri,
    encode_reference_image,
    merge_negative_prompt,
    save_image_bytes,
)
from sdk.exception.types import AppError
from sdk.host.url_safety import DnsResolver, open_public_http_stream
from sdk.logging import get_logger
from sdk.logging.redaction import REDACTED, redact_text

logger = get_logger(__name__)

MAX_CLOUD_IMAGE_BYTES = 32 * 1024 * 1024
MAX_IMAGE_REDIRECTS = 5
_DOWNLOAD_CHUNK_BYTES = 65536
_SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_REQUEST_ID_HEADERS = ("x-request-id", "x-trace-id", "request-id")


class _CallableGetSession:
    """Adapt a plain HTTP GET callable into the session interface expected by ``open_public_http_stream``."""

    def __init__(self, get_fn: Callable[..., Any]) -> None:
        self._get_fn = get_fn

    def get(self, url: str, **kwargs: Any) -> Any:
        return self._get_fn(url, **kwargs)


def _provider_label(provider: str) -> str:
    return str(provider or "").strip() or "Cloud"


def safe_log_token(value: Any) -> str:
    """Return a short identifier token safe for logs, redacting credential patterns."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    redacted = redact_text(raw)
    if redacted != raw or redacted == REDACTED or REDACTED in redacted:
        return REDACTED
    return redacted if _SAFE_TOKEN_RE.match(redacted) else ""


def _extract_safe_error_metadata(response: Any) -> tuple[str, str, int]:
    """Extract only safe error code, request ID, and response length without raw bodies."""
    provider_code = ""
    request_id = ""

    headers = getattr(response, "headers", None)
    if isinstance(headers, Mapping):
        lowered_headers = {str(k).lower(): v for k, v in headers.items()}
        for header_name in _REQUEST_ID_HEADERS:
            if header_name in lowered_headers:
                request_id = safe_log_token(lowered_headers[header_name])
                if request_id:
                    break

    try:
        payload = response.json()
    except Exception:
        payload = None

    if isinstance(payload, Mapping):
        error = payload.get("error")
        if isinstance(error, Mapping):
            provider_code = safe_log_token(error.get("code") or error.get("type"))
        if not provider_code:
            base_resp = payload.get("base_resp")
            if isinstance(base_resp, Mapping):
                status_val = base_resp.get("status_code")
                if status_val is not None:
                    provider_code = safe_log_token(status_val)
        if not provider_code:
            provider_code = safe_log_token(payload.get("code") or payload.get("type"))

    raw_text = getattr(response, "text", "")
    body_chars = len(raw_text) if isinstance(raw_text, str) else 0
    return provider_code, request_id, body_chars


def log_provider_error(
    provider: str,
    response: Any = None,
    *,
    event: str = "t2i.cloud.request_failed",
    provider_code: str = "",
    status_code: int | str | None = None,
) -> None:
    """Emit a redacted diagnostic log entry without provider error messages or reflected secrets."""
    label = _provider_label(provider)
    resp_status = getattr(response, "status_code", None) if response is not None else None
    resolved_status = status_code if status_code is not None else resp_status
    extracted_code, request_id, body_chars = (
        _extract_safe_error_metadata(response) if response is not None else ("", "", 0)
    )
    resolved_code = safe_log_token(provider_code) or extracted_code
    extra: dict[str, Any] = {
        "event": event,
        "provider": label,
        "status_code": resolved_status if isinstance(resolved_status, (int, str)) else None,
        "body_chars": body_chars,
    }
    if resolved_code:
        extra["provider_code"] = resolved_code
    if request_id:
        extra["request_id"] = request_id
    logger.warning(
        "Cloud T2I provider error (provider=%s, status=%s, code=%s)",
        label,
        extra["status_code"],
        resolved_code or "-",
        extra=extra,
    )


def normalize_base_url(
    base_url: str,
    default_url: str,
    *,
    strip_suffixes: tuple[str, ...] = (),
) -> str:
    """Normalize a cloud API base URL, stripping trailing slashes and endpoint suffixes."""
    cleaned = str(base_url or "").strip().rstrip("/")
    if not cleaned:
        return str(default_url).strip().rstrip("/")

    normalized_suffixes = tuple(
        s.strip().rstrip("/") for s in strip_suffixes if str(s or "").strip()
    )
    changed = True
    while changed and cleaned:
        changed = False
        lowered = cleaned.lower()
        for suffix in normalized_suffixes:
            if lowered.endswith(suffix.lower()):
                cleaned = cleaned[: len(cleaned) - len(suffix)].rstrip("/")
                changed = True
                break

    return cleaned or str(default_url).strip().rstrip("/")


def post_api_json(
    url: str,
    *,
    provider: str,
    headers: Mapping[str, str],
    timeout: float,
    json_payload: Any = None,
    data: Any = None,
    files: Any = None,
    post_fn: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Send an API POST request, map network failures to structured ``AppError``, and parse JSON."""
    label = _provider_label(provider)
    poster = post_fn or requests.post
    req_kwargs: dict[str, Any] = {
        "headers": dict(headers),
        "timeout": timeout,
    }
    if json_payload is not None:
        req_kwargs["json"] = json_payload
    if data is not None:
        req_kwargs["data"] = data
    if files is not None:
        req_kwargs["files"] = files

    try:
        response = poster(url, **req_kwargs)
    except requests.Timeout as exc:
        logger.warning(
            "Cloud T2I request timed out (provider=%s)",
            label,
            extra={"event": "t2i.cloud.request_timeout", "provider": label},
        )
        raise AppError(
            "t2i_timeout",
            params={"provider": label},
            fallback_message=f"{label} T2I request timed out.",
            http_status=504,
        ) from exc
    except requests.RequestException as exc:
        logger.warning(
            "Cloud T2I network request failed (provider=%s, error_type=%s)",
            label,
            type(exc).__name__,
            extra={
                "event": "t2i.cloud.network_error",
                "provider": label,
                "error_type": type(exc).__name__,
            },
        )
        raise AppError(
            "t2i_network_error",
            params={"provider": label},
            fallback_message=f"{label} T2I network request failed.",
            http_status=502,
        ) from exc

    return parse_api_json_response(response, label)


def parse_api_json_response(response: Any, provider: str) -> dict[str, Any]:
    """Validate an HTTP response from a cloud T2I API and return its JSON mapping."""
    label = _provider_label(provider)
    status_code = getattr(response, "status_code", 200)
    ok = getattr(response, "ok", None)
    is_error = (isinstance(status_code, int) and status_code >= 400) or (ok is False)
    if is_error:
        log_provider_error(label, response)
        numeric_status = status_code if isinstance(status_code, int) else 0
        if numeric_status in (401, 403):
            raise AppError(
                "t2i_auth_failed",
                params={"provider": label, "status": numeric_status},
                fallback_message=f"{label} T2I authentication failed (HTTP {numeric_status}).",
                http_status=502,
            )
        if numeric_status == 429:
            raise AppError(
                "t2i_rate_limited",
                params={"provider": label},
                fallback_message=f"{label} T2I rate limit exceeded.",
                http_status=429,
            )
        raise AppError(
            "t2i_request_failed",
            params={"provider": label, "status": numeric_status},
            fallback_message=f"{label} T2I request failed (HTTP {numeric_status}).",
            http_status=502,
        )

    try:
        data = response.json()
    except Exception as exc:
        logger.warning(
            "Cloud T2I returned invalid JSON response (provider=%s)",
            label,
            extra={"event": "t2i.cloud.invalid_json", "provider": label},
        )
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        ) from exc

    if not isinstance(data, dict):
        logger.warning(
            "Cloud T2I returned unexpected payload type (provider=%s)",
            label,
            extra={"event": "t2i.cloud.invalid_payload", "provider": label},
        )
        raise AppError(
            "t2i_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} T2I returned an invalid response.",
            http_status=502,
        )
    return data


def _invalid_image_url_error(provider: str) -> AppError:
    return AppError(
        "t2i_invalid_image_url",
        params={"provider": provider},
        fallback_message=f"{provider} T2I returned an unsafe or invalid image URL.",
        http_status=502,
    )


def _image_too_large_error(provider: str, max_bytes: int) -> AppError:
    max_mb = max(1, max_bytes // (1024 * 1024))
    return AppError(
        "t2i_image_too_large",
        params={"provider": provider, "maxMb": max_mb},
        fallback_message=f"{provider} T2I generated image exceeded the {max_mb} MB size limit.",
        http_status=502,
    )


def _download_failed_error(provider: str) -> AppError:
    return AppError(
        "t2i_download_failed",
        params={"provider": provider},
        fallback_message=f"{provider} T2I image download failed.",
        http_status=502,
    )


def _read_bounded_image_bytes(
    response: Any,
    *,
    provider: str,
    max_bytes: int,
) -> bytes:
    headers = getattr(response, "headers", None)
    if isinstance(headers, Mapping):
        for key, value in headers.items():
            if str(key).lower() == "content-length":
                try:
                    declared = int(str(value).strip())
                except (TypeError, ValueError):
                    declared = 0
                if declared > max_bytes:
                    raise _image_too_large_error(provider, max_bytes)
                break

    iter_content = getattr(response, "iter_content", None)
    if callable(iter_content):
        buf = bytearray()
        for chunk in iter_content(chunk_size=_DOWNLOAD_CHUNK_BYTES):
            if not chunk:
                continue
            if len(buf) + len(chunk) > max_bytes:
                raise _image_too_large_error(provider, max_bytes)
            buf.extend(chunk)
        if not buf:
            raise _download_failed_error(provider)
        return bytes(buf)

    content = getattr(response, "content", b"")
    if isinstance(content, (bytes, bytearray, memoryview)):
        if len(content) > max_bytes:
            raise _image_too_large_error(provider, max_bytes)
        if not content:
            raise _download_failed_error(provider)
        return bytes(content)

    raise _download_failed_error(provider)


def download_image_bytes(
    url: str,
    *,
    provider: str = "",
    timeout: float = 120.0,
    headers: Mapping[str, str] | None = None,
    max_bytes: int = MAX_CLOUD_IMAGE_BYTES,
    max_redirects: int = MAX_IMAGE_REDIRECTS,
    get_fn: Callable[..., Any] | None = None,
    resolver: DnsResolver | None = None,
) -> bytes:
    """Download generated image bytes over HTTPS from a validated public host with a size cap."""
    label = _provider_label(provider)
    clean_url = str(url or "").strip()
    if not clean_url:
        raise _invalid_image_url_error(label)
    if max_bytes <= 0:
        raise ValueError("max_bytes must be positive.")

    session_ctx = None if get_fn is not None else requests.Session()
    session: Any = (
        _CallableGetSession(get_fn) if get_fn is not None else session_ctx
    )
    try:
        try:
            with open_public_http_stream(
                session,
                clean_url,
                timeout=timeout,
                max_redirects=max_redirects,
                resolver=resolver,
                allowed_schemes=("https",),
                headers=headers,
            ) as (_final_url, response):
                status_code = getattr(response, "status_code", 200)
                ok = getattr(response, "ok", None)
                if (isinstance(status_code, int) and status_code >= 400) or (ok is False):
                    log_provider_error(
                        label, response, event="t2i.cloud.download_failed"
                    )
                    raise _download_failed_error(label)
                return _read_bounded_image_bytes(
                    response, provider=label, max_bytes=max_bytes
                )
        except AppError:
            raise
        except ValueError as exc:
            parsed = urlsplit(clean_url)
            safe_scheme = safe_log_token(parsed.scheme.lower())
            safe_host = safe_log_token(parsed.hostname)
            logger.warning(
                "Cloud T2I rejected image URL (provider=%s, scheme=%s, host=%s)",
                label,
                safe_scheme or "-",
                safe_host or "-",
                extra={
                    "event": "t2i.cloud.image_url_rejected",
                    "provider": label,
                    "scheme": safe_scheme,
                    "host": safe_host,
                },
            )
            raise _invalid_image_url_error(label) from exc
        except requests.Timeout as exc:
            logger.warning(
                "Cloud T2I image download timed out (provider=%s)",
                label,
                extra={"event": "t2i.cloud.download_timeout", "provider": label},
            )
            raise AppError(
                "t2i_timeout",
                params={"provider": label},
                fallback_message=f"{label} T2I request timed out.",
                http_status=504,
            ) from exc
        except requests.RequestException as exc:
            logger.warning(
                "Cloud T2I image download failed (provider=%s, error_type=%s)",
                label,
                type(exc).__name__,
                extra={
                    "event": "t2i.cloud.download_failed",
                    "provider": label,
                    "error_type": type(exc).__name__,
                },
            )
            raise _download_failed_error(label) from exc
    finally:
        if session_ctx is not None:
            session_ctx.close()


__all__ = [
    "MAX_CLOUD_IMAGE_BYTES",
    "MAX_IMAGE_REDIRECTS",
    "clamp_seed",
    "decode_base64_image",
    "download_image_bytes",
    "encode_reference_data_uri",
    "encode_reference_image",
    "log_provider_error",
    "merge_negative_prompt",
    "normalize_base_url",
    "parse_api_json_response",
    "post_api_json",
    "safe_log_token",
    "save_image_bytes",
]
