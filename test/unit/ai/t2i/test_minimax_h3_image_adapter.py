"""Unit tests for MiniMax-H3-Image generation/editing and legacy image-01 parity."""

from __future__ import annotations

import base64
from collections.abc import Mapping
from io import BytesIO
import logging
from pathlib import Path
import socket
from unittest.mock import Mock

from PIL import Image
import pytest

from ai.t2i.adapters import MiniMaxImageT2IAdapter
from sdk.exception.types import AppError


def _public_addrinfo(_host, port, *_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))]


def _png_bytes(color: tuple[int, int, int] = (24, 48, 96)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (8, 8), color).save(buf, format="PNG")
    return buf.getvalue()


def _jpeg_bytes(color: tuple[int, int, int] = (200, 100, 50)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (8, 8), color).save(buf, format="JPEG")
    return buf.getvalue()


def _mock_response(
    *,
    status_code: int = 200,
    json_data: object = None,
    content: bytes = b"",
    text: str = "",
    headers: Mapping[str, str] | None = None,
) -> Mock:
    resp = Mock()
    resp.status_code = status_code
    resp.ok = status_code < 400
    resp.content = content
    resp.text = text
    resp.headers = dict(headers or {})
    resp.close = Mock()
    resp.iter_content = Mock(
        side_effect=lambda chunk_size=65536: iter([content]) if content else iter(())
    )
    if json_data is not None:
        resp.json.return_value = json_data
    else:
        resp.json.side_effect = ValueError("No JSON")
    return resp


def test_minimax_h3_image_edit_uses_edits_endpoint_and_images_payload(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    png = _png_bytes()
    b64 = base64.b64encode(png).decode("ascii")
    calls: list[dict] = []

    def fake_post(url: str, **kwargs):
        calls.append({"url": url, **kwargs})
        return _mock_response(
            json_data={
                "created": 1792308678,
                "data": [{"b64_json": b64, "size": "1536x2048"}],
            }
        )

    monkeypatch.setattr("ai.t2i.adapters.minimax_image.requests.post", fake_post)

    ref1 = tmp_path / "ref1.png"
    ref2 = tmp_path / "ref2.jpg"
    ref1.write_bytes(png)
    ref2.write_bytes(_jpeg_bytes())

    adapter = MiniMaxImageT2IAdapter(
        api_key="mm-key",
        base_url="https://api.minimaxi.com/v1/images/edits/",
        model="MiniMax-H3-Image",
        aspect_ratio="3:4",
        image_size="2K",
        response_format="base64",
    )
    out = tmp_path / "sprite.png"
    saved = adapter.generate_image(
        "happy expression",
        file_path=str(out),
        reference_image_path=str(ref1),
        last_reference_image_path=str(ref2),
        seed=42,
    )

    assert saved == str(out.resolve())
    assert out.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
    assert len(calls) == 1
    assert calls[0]["url"] == "https://api.minimaxi.com/v1/images/edits"
    payload = calls[0]["json"]
    assert payload["model"] == "MiniMax-H3-Image"
    assert payload["response_format"] == "b64_json"
    assert payload["aspect_ratio"] == "3:4"
    assert payload["area"] == "2K"
    assert payload["n"] == 1
    assert len(payload["images"]) == 2
    assert payload["images"][0]["image_url"].startswith("data:image/png;base64,")
    assert payload["images"][1]["image_url"].startswith("data:image/jpeg;base64,")
    for legacy_key in ("size", "subject_reference", "prompt_optimizer", "seed"):
        assert legacy_key not in payload


def test_minimax_h3_image_highspeed_generation_and_url_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    jpg = _jpeg_bytes()
    post_calls: list[dict] = []
    get_calls: list[str] = []

    def fake_post(url: str, **kwargs):
        post_calls.append({"url": url, **kwargs})
        return _mock_response(
            json_data={"data": [{"url": "https://cdn.example/out.jpg"}]}
        )

    def fake_get(url: str, **_kwargs):
        get_calls.append(url)
        return _mock_response(content=jpg, headers={"Content-Type": "image/jpeg"})

    monkeypatch.setattr("ai.t2i.adapters.minimax_image.requests.post", fake_post)
    monkeypatch.setattr("ai.t2i.adapters.minimax_image.requests.get", fake_get)
    monkeypatch.setattr("sdk.host.url_safety.socket.getaddrinfo", _public_addrinfo)

    adapter = MiniMaxImageT2IAdapter(
        api_key="mm-key",
        base_url="https://api.minimaxi.com/v1/images/generations",
        model="MiniMax-H3-Image-Highspeed",
        aspect_ratio="auto",
        image_size="auto",
        response_format="url",
    )
    out = tmp_path / "gen.png"
    saved = adapter.generate_image("heroine portrait", file_path=str(out))

    assert saved == str(out.resolve())
    assert out.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
    assert post_calls[0]["url"] == "https://api.minimaxi.com/v1/images/generations"
    payload = post_calls[0]["json"]
    assert payload["model"] == "MiniMax-H3-Image-Highspeed"
    assert payload["response_format"] == "url"
    for omitted in ("images", "aspect_ratio", "area", "size"):
        assert omitted not in payload
    assert get_calls == ["https://cdn.example/out.jpg"]


def test_minimax_h3_explicit_size_omits_aspect_ratio_and_area(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    b64 = base64.b64encode(_png_bytes()).decode("ascii")
    calls: list[dict] = []

    monkeypatch.setattr(
        "ai.t2i.adapters.minimax_image.requests.post",
        lambda url, **kw: (
            calls.append({"url": url, **kw}),
            _mock_response(json_data={"data": [{"b64_json": b64}]}),
        )[1],
    )

    adapter = MiniMaxImageT2IAdapter(
        api_key="mm-key",
        model="MiniMax-H3-Image",
        aspect_ratio="16:9",
        image_size="4K",
        response_format="b64_json",
    )
    adapter.generate_image(
        "landscape",
        file_path=str(tmp_path / "sized.png"),
        size="2720x1536",
    )

    payload = calls[0]["json"]
    assert payload["size"] == "2720x1536"
    assert "aspect_ratio" not in payload
    assert "area" not in payload


def test_minimax_h3_item_error_redacts_secrets_and_logs_safe_code(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "sk-1234567890abcdef"
    monkeypatch.setattr(
        "ai.t2i.adapters.minimax_image.requests.post",
        lambda *_a, **_kw: _mock_response(
            json_data={
                "data": [
                    {
                        "error": {
                            "code": "1027",
                            "message": f"secret {secret} leaked",
                        }
                    }
                ]
            }
        ),
    )

    with caplog.at_level(logging.WARNING):
        with pytest.raises(AppError) as exc_info:
            MiniMaxImageT2IAdapter(
                api_key="mm-key",
                model="MiniMax-H3-Image",
            ).generate_image("draw")

    assert exc_info.value.error_code == "t2i_request_failed"
    assert exc_info.value.error_params == {"provider": "MiniMax", "status": 1027}
    assert secret not in str(exc_info.value)
    assert "leaked" not in str(exc_info.value)
    assert secret not in caplog.text
    assert "leaked" not in caplog.text


def test_minimax_legacy_image_01_normalizes_auto_aspect_ratio_and_reuse_flag(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    b64 = base64.b64encode(_png_bytes()).decode("ascii")
    calls: list[dict] = []

    monkeypatch.setattr(
        "ai.t2i.adapters.minimax_image.requests.post",
        lambda url, **kw: (
            calls.append({"url": url, **kw}),
            _mock_response(
                json_data={
                    "base_resp": {"status_code": 0},
                    "data": {"image_base64": [b64]},
                }
            ),
        )[1],
    )

    adapter = MiniMaxImageT2IAdapter(
        api_key="mm-key",
        model="image-01",
        aspect_ratio="auto",
        reuse_llm_key=True,
    )
    assert adapter.reuse_llm_key is True
    assert "reuse_llm_key" in MiniMaxImageT2IAdapter.get_config_schema()
    assert "image_size" in MiniMaxImageT2IAdapter.get_config_schema()

    adapter.generate_image("portrait", file_path=str(tmp_path / "legacy.png"))
    assert calls[0]["url"] == "https://api.minimaxi.com/v1/image_generation"
    assert calls[0]["json"]["aspect_ratio"] == "1:1"
