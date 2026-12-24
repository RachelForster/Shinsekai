"""Shared HTTP transport, SSRF-safe audio download, and redacted error helpers for cloud TTS."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import json
import re
from typing import Any
from urllib.parse import urlparse, urlsplit

import requests

from ai.tts.adapters.cloud_audio_io import (
    MAX_REF_AUDIO_BYTES,
    audio_format_extension,
    encode_ref_audio_data_uri,
    resolve_character_voice_from_map,
    write_audio_bytes,
)
from sdk.exception.types import AppError
from sdk.host.url_safety import DnsResolver, open_public_http_stream
from sdk.logging import get_logger
from sdk.logging.redaction import REDACTED, redact_text

logger = get_logger(__name__)

MAX_CLOUD_AUDIO_BYTES = 32 * 1024 * 1024
MAX_AUDIO_REDIRECTS = 5
_DOWNLOAD_CHUNK_BYTES = 65536
_SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_REQUEST_ID_HEADERS = ("x-request-id", "x-trace-id", "request-id")

__all__ = [
    "MAX_AUDIO_REDIRECTS", "MAX_CLOUD_AUDIO_BYTES", "MAX_REF_AUDIO_BYTES",
    "audio_format_extension", "download_tts_audio_bytes", "encode_ref_audio_data_uri",
    "is_loopback_http_url", "log_cloud_tts_error", "normalize_cloud_tts_base_url",
    "post_tts_audio", "post_tts_json", "resolve_character_voice_from_map",
    "safe_log_token", "write_audio_bytes",
]


class _CallableGetSession:
    """Adapt a plain HTTP GET callable to the session interface of ``open_public_http_stream``."""

    def __init__(self, get_fn: Callable[..., Any]) -> None:
        self._get_fn = get_fn

    def get(self, url: str, **kwargs: Any) -> Any:
        return self._get_fn(url, **kwargs)


def _provider_label(provider: str) -> str:
    return str(provider or "").strip() or "Cloud"


def safe_log_token(value: Any) -> str:
    """Return a short identifier token safe for logs, redacting credentials."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    redacted = redact_text(raw)
    if redacted != raw or redacted == REDACTED or REDACTED in redacted:
        return REDACTED
    return redacted if _SAFE_TOKEN_RE.match(redacted) else ""


def validate_http_url(url: str, *, provider: str) -> str:
    """Validate that ``url`` is an http(s) URL without quotes or control characters."""
    label = _provider_label(provider)
    clean = str(url or "").strip()
    if (
        not clean
        or '"' in clean
        or "'" in clean
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in clean)
    ):
        raise AppError(
            "tts_cloud_base_url_invalid",
            params={"provider": label},
            fallback_message=f"{label} TTS base URL must be a valid http(s) URL without quotes.",
            http_status=400,
        )
    parsed = urlparse(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise AppError(
            "tts_cloud_base_url_invalid",
            params={"provider": label},
            fallback_message=f"{label} TTS base URL must be a valid http(s) URL without quotes.",
            http_status=400,
        )
    return clean


def normalize_cloud_tts_base_url(
    base_url: str,
    default_url: str,
    *,
    strip_suffixes: tuple[str, ...] = (),
) -> str:
    """Normalize a cloud TTS endpoint base URL, stripping trailing slashes and suffixes."""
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


def is_loopback_http_url(url: str) -> bool:
    """Return True when ``url`` points to loopback/localhost."""
    parsed = urlparse(str(url or "").strip())
    host = (parsed.hostname or "").strip().lower()
    return parsed.scheme in {"http", "https"} and host in {
        "127.0.0.1",
        "localhost",
        "0.0.0.0",
        "::1",
    }


def _read_bounded_prefix(response: Any, max_bytes: int = 65536) -> bytes | None:
    iter_content = getattr(response, "iter_content", None)
    if not callable(iter_content):
        return None
    buf = bytearray()
    for chunk in iter_content(chunk_size=16384):
        if not chunk:
            continue
        remaining = max_bytes - len(buf)
        if remaining <= 0:
            break
        buf.extend(chunk[:remaining])
        if len(buf) >= max_bytes:
            break
    return bytes(buf)


def _extract_safe_error_metadata(response: Any) -> tuple[str, str, int]:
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
    streamed = _read_bounded_prefix(response)
    payload: Any = None
    body_chars = 0
    if streamed is not None:
        body_chars = len(streamed)
        if streamed:
            try:
                payload = json.loads(streamed.decode("utf-8", errors="replace"))
            except Exception:
                payload = None
    if payload is None:
        try:
            payload = response.json()
        except Exception:
            payload = None
    if body_chars == 0 and streamed is None:
        raw_text = getattr(response, "text", "")
        body_chars = len(raw_text) if isinstance(raw_text, str) else 0
    if isinstance(payload, Mapping):
        error = payload.get("error")
        if isinstance(error, Mapping):
            provider_code = safe_log_token(error.get("code") or error.get("type"))
        if not provider_code:
            base_resp = payload.get("base_resp")
            if isinstance(base_resp, Mapping) and base_resp.get("status_code") is not None:
                provider_code = safe_log_token(base_resp.get("status_code"))
        if not provider_code:
            provider_code = safe_log_token(payload.get("code") or payload.get("type"))
    return provider_code, request_id, body_chars


def log_cloud_tts_error(
    provider: str,
    response: Any = None,
    *,
    event: str = "tts.cloud.request_failed",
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
        "Cloud TTS provider error (provider=%s, status=%s, code=%s)",
        label,
        extra["status_code"],
        resolved_code or "-",
        extra=extra,
    )


def _raise_for_http_error(response: Any, label: str) -> None:
    status_code = getattr(response, "status_code", 200)
    ok = getattr(response, "ok", None)
    if not ((isinstance(status_code, int) and status_code >= 400) or (ok is False)):
        return
    log_cloud_tts_error(label, response)
    numeric_status = status_code if isinstance(status_code, int) else 0
    if numeric_status in (401, 403):
        raise AppError(
            "tts_auth_failed",
            params={"provider": label, "status": numeric_status},
            fallback_message=f"{label} TTS authentication failed (HTTP {numeric_status}).",
            http_status=502,
        )
    if numeric_status == 429:
        raise AppError(
            "tts_rate_limited",
            params={"provider": label},
            fallback_message=f"{label} TTS rate limit exceeded.",
            http_status=429,
        )
    raise AppError(
        "tts_request_failed",
        params={"provider": label, "status": numeric_status},
        fallback_message=f"{label} TTS request failed (HTTP {numeric_status}).",
        http_status=502,
    )


def _perform_post(
    url: str,
    *,
    provider: str,
    headers: Mapping[str, str],
    timeout: float,
    json_payload: Any = None,
    data: Any = None,
    session: Any = None,
    post_fn: Callable[..., Any] | None = None,
    stream: bool = False,
) -> Any:
    label = _provider_label(provider)
    validate_http_url(url, provider=label)
    poster = post_fn or (session.post if session is not None else requests.post)
    req_kwargs: dict[str, Any] = {"headers": dict(headers), "timeout": timeout}
    if stream:
        req_kwargs["stream"] = True
    if json_payload is not None:
        req_kwargs["json"] = json_payload
    if data is not None:
        req_kwargs["data"] = data
    try:
        response = poster(url, **req_kwargs)
    except requests.Timeout as exc:
        logger.warning(
            "Cloud TTS request timed out (provider=%s)",
            label,
            extra={"event": "tts.cloud.request_timeout", "provider": label},
        )
        raise AppError(
            "tts_timeout",
            params={"provider": label},
            fallback_message=f"{label} TTS request timed out.",
            http_status=504,
        ) from exc
    except requests.RequestException as exc:
        err_type = type(exc).__name__
        logger.warning(
            "Cloud TTS network request failed (provider=%s, error_type=%s)",
            label,
            err_type,
            extra={"event": "tts.cloud.network_error", "provider": label, "error_type": err_type},
        )
        raise AppError(
            "tts_network_error",
            params={"provider": label},
            fallback_message=f"{label} TTS network request failed.",
            http_status=502,
        ) from exc
    try:
        _raise_for_http_error(response, label)
    except BaseException:
        close_fn = getattr(response, "close", None)
        if callable(close_fn):
            close_fn()
        raise
    return response


def _read_bounded_audio_bytes(
    response: Any,
    *,
    provider: str,
    max_bytes: int,
) -> bytes:
    label = _provider_label(provider)
    max_mb = max(1, max_bytes // (1024 * 1024))
    too_large_msg = f"{label} TTS audio exceeded the {max_mb} MB size limit."
    headers = getattr(response, "headers", None)
    if isinstance(headers, Mapping):
        for key, value in headers.items():
            if str(key).lower() == "content-length":
                try:
                    declared = int(str(value).strip())
                except (TypeError, ValueError):
                    declared = 0
                if declared > max_bytes:
                    raise AppError(
                        "tts_audio_too_large",
                        params={"provider": label, "maxMb": max_mb},
                        fallback_message=too_large_msg,
                        http_status=502,
                    )
                break

    iter_content = getattr(response, "iter_content", None)
    if callable(iter_content):
        buf = bytearray()
        for chunk in iter_content(chunk_size=_DOWNLOAD_CHUNK_BYTES):
            if not chunk:
                continue
            if len(buf) + len(chunk) > max_bytes:
                raise AppError(
                    "tts_audio_too_large",
                    params={"provider": label, "maxMb": max_mb},
                    fallback_message=too_large_msg,
                    http_status=502,
                )
            buf.extend(chunk)
        if buf:
            return bytes(buf)
        raise AppError(
            "tts_download_failed",
            params={"provider": label},
            fallback_message=f"{label} TTS returned empty audio.",
            http_status=502,
        )

    content = getattr(response, "content", None)
    if isinstance(content, (bytes, bytearray, memoryview)):
        if len(content) > max_bytes:
            raise AppError(
                "tts_audio_too_large",
                params={"provider": label, "maxMb": max_mb},
                fallback_message=too_large_msg,
                http_status=502,
            )
        if content:
            return bytes(content)

    raise AppError(
        "tts_download_failed",
        params={"provider": label},
        fallback_message=f"{label} TTS returned empty audio.",
        http_status=502,
    )


def post_tts_audio(
    url: str,
    *,
    provider: str,
    headers: Mapping[str, str],
    timeout: float,
    json_payload: Any = None,
    data: Any = None,
    session: Any = None,
    post_fn: Callable[..., Any] | None = None,
    max_bytes: int = MAX_CLOUD_AUDIO_BYTES,
) -> bytes:
    """POST a synthesis request and return bounded raw audio bytes."""
    response = _perform_post(
        url,
        provider=provider,
        headers=headers,
        timeout=timeout,
        json_payload=json_payload,
        data=data,
        session=session,
        post_fn=post_fn,
        stream=True,
    )
    try:
        return _read_bounded_audio_bytes(response, provider=provider, max_bytes=max_bytes)
    finally:
        close_fn = getattr(response, "close", None)
        if callable(close_fn):
            close_fn()


def post_tts_json(
    url: str,
    *,
    provider: str,
    headers: Mapping[str, str],
    timeout: float,
    json_payload: Any = None,
    session: Any = None,
    post_fn: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """POST a synthesis request and parse the JSON response safely."""
    label = _provider_label(provider)
    response = _perform_post(
        url,
        provider=label,
        headers=headers,
        timeout=timeout,
        json_payload=json_payload,
        session=session,
        post_fn=post_fn,
    )
    try:
        data = response.json()
    except Exception as exc:
        logger.warning(
            "Cloud TTS returned invalid JSON response (provider=%s)",
            label,
            extra={"event": "tts.cloud.invalid_json", "provider": label},
        )
        raise AppError(
            "tts_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} TTS returned an invalid response.",
            http_status=502,
        ) from exc
    if not isinstance(data, dict):
        raise AppError(
            "tts_invalid_response",
            params={"provider": label},
            fallback_message=f"{label} TTS returned an invalid response.",
            http_status=502,
        )
    return data


def download_tts_audio_bytes(
    url: str,
    *,
    provider: str,
    timeout: float = 60.0,
    headers: Mapping[str, str] | None = None,
    max_bytes: int = MAX_CLOUD_AUDIO_BYTES,
    max_redirects: int = MAX_AUDIO_REDIRECTS,
    session: Any = None,
    get_fn: Callable[..., Any] | None = None,
    resolver: DnsResolver | None = None,
) -> bytes:
    """Download synthesized audio over HTTPS from a validated public host with a size cap."""
    label = _provider_label(provider)
    clean_url = str(url or "").strip()
    if not clean_url:
        raise AppError(
            "tts_invalid_audio_url",
            params={"provider": label},
            fallback_message=f"{label} TTS returned an unsafe or invalid audio URL.",
            http_status=502,
        )
    own_session = None if (get_fn is not None or session is not None) else requests.Session()
    active_session: Any = (
        _CallableGetSession(get_fn) if get_fn is not None else (session or own_session)
    )
    try:
        try:
            with open_public_http_stream(
                active_session,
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
                    log_cloud_tts_error(label, response, event="tts.cloud.download_failed")
                    raise AppError(
                        "tts_download_failed",
                        params={"provider": label},
                        fallback_message=f"{label} TTS audio download failed.",
                        http_status=502,
                    )
                return _read_bounded_audio_bytes(response, provider=label, max_bytes=max_bytes)
        except AppError:
            raise
        except ValueError as exc:
            parsed = urlsplit(clean_url)
            logger.warning(
                "Cloud TTS rejected audio URL (provider=%s, scheme=%s, host=%s)",
                label,
                safe_log_token(parsed.scheme.lower()) or "-",
                safe_log_token(parsed.hostname) or "-",
                extra={"event": "tts.cloud.audio_url_rejected", "provider": label},
            )
            raise AppError(
                "tts_invalid_audio_url",
                params={"provider": label},
                fallback_message=f"{label} TTS returned an unsafe or invalid audio URL.",
                http_status=502,
            ) from exc
        except requests.Timeout as exc:
            raise AppError(
                "tts_timeout",
                params={"provider": label},
                fallback_message=f"{label} TTS request timed out.",
                http_status=504,
            ) from exc
        except requests.RequestException as exc:
            raise AppError(
                "tts_download_failed",
                params={"provider": label},
                fallback_message=f"{label} TTS audio download failed.",
                http_status=502,
            ) from exc
    finally:
        if own_session is not None:
            own_session.close()

