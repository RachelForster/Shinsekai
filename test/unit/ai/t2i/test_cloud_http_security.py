"""Security and config-resolution unit tests for cloud T2I downloads and errors."""

from __future__ import annotations

import logging
import socket
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.t2i.adapters import GeminiImageT2IAdapter, MiniMaxImageT2IAdapter
from ai.t2i.cloud_http import download_image_bytes, parse_api_json_response
from config.models.api_settings import ApiConfig
from config.providers.t2i import resolve_cloud_t2i_api_key, resolve_cloud_t2i_base_url
from sdk.exception.types import AppError


def _addrinfo(ip: str, port: int = 443):
    family = socket.AF_INET6 if ":" in ip else socket.AF_INET
    sockaddr = (ip, port, 0, 0) if family == socket.AF_INET6 else (ip, port)
    return [(family, socket.SOCK_STREAM, 6, "", sockaddr)]


def _mock_response(
    *,
    status_code: int = 200,
    json_data: object = None,
    text: str = "",
    headers: dict[str, str] | None = None,
    chunks: list[bytes] | None = None,
) -> Mock:
    resp = Mock()
    resp.status_code = status_code
    resp.ok = status_code < 400
    resp.text = text
    resp.headers = dict(headers or {})
    resp.close = Mock()
    payload_chunks = chunks if chunks is not None else []
    resp.content = b"".join(payload_chunks)
    resp.iter_content = Mock(side_effect=lambda chunk_size=65536: iter(payload_chunks))
    if json_data is not None:
        resp.json.return_value = json_data
    else:
        resp.json.side_effect = ValueError("No JSON")
    return resp


@pytest.mark.parametrize(
    "unsafe_url",
    [
        "",
        "http://93.184.216.34/image.png",
        "https://127.0.0.1/image.png",
        "https://localhost/image.png",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.8/internal.png",
        "https://[::1]/image.png",
        "https://user:pass@cdn.example.com/image.png",
    ],
)
def test_download_image_bytes_blocks_non_https_and_non_public_targets(
    unsafe_url: str, caplog: pytest.LogCaptureFixture
) -> None:
    called = False

    def should_not_connect(*_args, **_kwargs):
        nonlocal called
        called = True
        return _mock_response(chunks=[b"png"])

    with caplog.at_level(logging.WARNING):
        with pytest.raises(AppError) as exc_info:
            download_image_bytes(
                unsafe_url,
                provider="OpenAI",
                get_fn=should_not_connect,
                resolver=lambda *_a, **_kw: _addrinfo("93.184.216.34"),
            )

    assert exc_info.value.error_code == "t2i_invalid_image_url"
    assert not called


def test_download_image_bytes_blocks_private_dns_and_unsafe_redirects(
    caplog: pytest.LogCaptureFixture,
) -> None:
    called = False

    def should_not_connect(*_args, **_kwargs):
        nonlocal called
        called = True
        return _mock_response(chunks=[b"ok"])

    with pytest.raises(AppError) as dns_exc:
        download_image_bytes(
            "https://rebind.example.com/a.png?token=sk-secret-value-12345",
            provider="OpenAI",
            get_fn=should_not_connect,
            resolver=lambda *_a, **_kw: _addrinfo("192.168.1.20"),
        )
    assert dns_exc.value.error_code == "t2i_invalid_image_url"
    assert not called

    dns_map = {
        "short.example.com": _addrinfo("1.1.1.1"),
        "public.example.com": _addrinfo("8.8.8.8"),
    }
    visited: list[str] = []

    def fake_get(url: str, **kwargs):
        assert kwargs["allow_redirects"] is False
        visited.append(url)
        if url == "https://short.example.com/to-private":
            return _mock_response(
                status_code=302,
                headers={"Location": "https://127.0.0.1/secret.png"},
            )
        if url == "https://short.example.com/to-http":
            return _mock_response(
                status_code=302,
                headers={"Location": "http://public.example.com/image.png"},
            )
        if url.startswith("https://short.example.com/loop"):
            return _mock_response(status_code=302, headers={"Location": "/loop-next"})
        return _mock_response(chunks=[b"PNGDATA"])

    with caplog.at_level(logging.WARNING):
        with pytest.raises(AppError) as redirect_private:
            download_image_bytes(
                "https://short.example.com/to-private",
                provider="SiliconFlow",
                get_fn=fake_get,
                resolver=lambda host, port, type=0: dns_map[host],
            )
    assert redirect_private.value.error_code == "t2i_invalid_image_url"
    assert visited == ["https://short.example.com/to-private"]

    visited.clear()
    with pytest.raises(AppError) as redirect_http:
        download_image_bytes(
            "https://short.example.com/to-http",
            provider="Doubao Seedream",
            get_fn=fake_get,
            resolver=lambda host, port, type=0: dns_map[host],
        )
    assert redirect_http.value.error_code == "t2i_invalid_image_url"
    assert visited == ["https://short.example.com/to-http"]

    with pytest.raises(AppError) as too_many_hops:
        download_image_bytes(
            "https://short.example.com/loop",
            provider="OpenAI",
            max_redirects=1,
            get_fn=fake_get,
            resolver=lambda host, port, type=0: dns_map[host],
        )
    assert too_many_hops.value.error_code == "t2i_invalid_image_url"

    ok = download_image_bytes(
        "https://public.example.com/ok.png",
        provider="OpenAI",
        get_fn=fake_get,
        resolver=lambda host, port, type=0: dns_map[host],
    )
    assert ok == b"PNGDATA"


def test_download_image_bytes_enforces_content_length_and_stream_size_caps() -> None:
    resolver = lambda *_a, **_kw: _addrinfo("93.184.216.34")
    iter_consumed = False

    def oversized_header_get(_url: str, **_kwargs):
        def _iter(chunk_size: int = 65536):
            nonlocal iter_consumed
            iter_consumed = True
            yield b"0123456789"

        resp = _mock_response(headers={"Content-Length": "2048"})
        resp.iter_content = _iter
        return resp

    with pytest.raises(AppError) as header_exc:
        download_image_bytes(
            "https://cdn.example.com/big.png",
            provider="OpenAI",
            max_bytes=1024,
            get_fn=oversized_header_get,
            resolver=resolver,
        )
    assert header_exc.value.error_code == "t2i_image_too_large"
    assert not iter_consumed

    chunks_read = 0

    def streaming_overflow_get(_url: str, **_kwargs):
        def _iter(chunk_size: int = 65536):
            nonlocal chunks_read
            for _ in range(5):
                chunks_read += 1
                yield b"x" * 400

        resp = _mock_response()
        resp.iter_content = _iter
        return resp

    with pytest.raises(AppError) as stream_exc:
        download_image_bytes(
            "https://cdn.example.com/stream.png",
            provider="MiniMax",
            max_bytes=1000,
            get_fn=streaming_overflow_get,
            resolver=resolver,
        )
    assert stream_exc.value.error_code == "t2i_image_too_large"
    assert stream_exc.value.error_params == {"provider": "MiniMax", "maxMb": 1}
    assert chunks_read == 3


def test_provider_errors_are_structured_and_never_leak_secrets_or_prompts(
    caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret = "sk-secret-value-12345"
    prompt_leak = "SECRET_USER_PROMPT_XYZ"

    cases = [
        (
            401,
            {"error": {"message": f"Invalid {secret}", "code": secret}},
            f"{secret} {prompt_leak}",
            "t2i_auth_failed",
        ),
        (
            429,
            {"detail": f"Rate limit on {prompt_leak}"},
            prompt_leak,
            "t2i_rate_limited",
        ),
        (
            500,
            {"error": {"message": f"Upstream failed with {secret} and {prompt_leak}"}},
            secret,
            "t2i_request_failed",
        ),
    ]

    with caplog.at_level(logging.WARNING):
        for status, payload, text, expected_code in cases:
            resp = _mock_response(
                status_code=status,
                json_data=payload,
                text=text,
                headers={"x-request-id": "req-123"},
            )
            with pytest.raises(AppError) as exc_info:
                parse_api_json_response(resp, "OpenAI")
            assert exc_info.value.error_code == expected_code
            assert secret not in str(exc_info.value)
            assert prompt_leak not in str(exc_info.value)
            assert secret not in str(exc_info.value.error_params)
            assert prompt_leak not in str(exc_info.value.error_params)

        monkeypatch.setattr(
            "ai.t2i.adapters.minimax_image.requests.post",
            lambda *_a, **_kw: _mock_response(
                json_data={
                    "base_resp": {
                        "status_code": 1004,
                        "status_msg": f"bad token {secret} prompt={prompt_leak}",
                    }
                }
            ),
        )
        with pytest.raises(AppError) as mm_exc:
            MiniMaxImageT2IAdapter(api_key="mm-key").generate_image("draw")
        assert mm_exc.value.error_code == "t2i_request_failed"
        assert secret not in str(mm_exc.value)
        assert prompt_leak not in str(mm_exc.value)

        monkeypatch.setattr(
            "ai.t2i.adapters.gemini_image.requests.post",
            lambda *_a, **_kw: _mock_response(
                json_data={
                    "candidates": [
                        {
                            "finishReason": "SAFETY",
                            "content": {"parts": [{"text": f"Refused {prompt_leak}"}]},
                        }
                    ]
                }
            ),
        )
        with pytest.raises(AppError) as gm_exc:
            GeminiImageT2IAdapter(api_key="gm-key").generate_image("draw")
        assert gm_exc.value.error_code == "t2i_no_image_returned"
        assert prompt_leak not in str(gm_exc.value)

    assert secret not in caplog.text
    assert prompt_leak not in caplog.text
    for record in caplog.records:
        assert secret not in str(getattr(record, "__dict__", {}))
        assert prompt_leak not in str(getattr(record, "__dict__", {}))


def test_resolve_cloud_t2i_helpers_handle_explicit_inherited_and_non_cloud() -> None:
    cfg = ApiConfig(
        llm_provider="ChatGPT",
        llm_base_url="https://llm-proxy.example/v1",
        llm_api_key={"ChatGPT": "sk-llm-openai", "Gemini": "sk-llm-gemini"},
        llm_base_urls={"Gemini": "https://generativelanguage.googleapis.com/v1beta/openai"},
        t2i_extra_configs={
            "openai": {"reuse_llm_key": True, "api_key": "", "base_url": ""},
            "gemini": {"reuse_llm_key": True},
            "siliconflow": {"reuse_llm_key": False, "api_key": "sk-sf-only"},
        },
    )

    assert resolve_cloud_t2i_api_key(cfg, "openai") == "sk-llm-openai"
    assert resolve_cloud_t2i_base_url(cfg, "openai") == "https://llm-proxy.example/v1"
    assert resolve_cloud_t2i_api_key(cfg, "gemini") == "sk-llm-gemini"
    assert (
        resolve_cloud_t2i_base_url(cfg, "gemini")
        == "https://generativelanguage.googleapis.com"
    )
    assert resolve_cloud_t2i_api_key(cfg, "siliconflow") == "sk-sf-only"
    assert (
        resolve_cloud_t2i_base_url(cfg, "siliconflow")
        == "https://api.siliconflow.cn/v1"
    )
    assert resolve_cloud_t2i_api_key(cfg, "minimax") == ""
    assert resolve_cloud_t2i_api_key(cfg, "comfyui") == ""
    assert resolve_cloud_t2i_base_url(cfg, "comfyui") == ""
    assert resolve_cloud_t2i_api_key(SimpleNamespace(), "openai") == ""
