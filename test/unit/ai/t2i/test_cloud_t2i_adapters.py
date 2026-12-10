"""Unit tests for built-in cloud T2I adapters and credential reuse config."""

from __future__ import annotations

import base64
from collections.abc import Mapping
from io import BytesIO
from pathlib import Path
import socket
import tempfile
from types import SimpleNamespace
from unittest.mock import Mock

from PIL import Image
import pytest

from ai.t2i.adapters import (
    DoubaoSeedreamT2IAdapter,
    GeminiImageT2IAdapter,
    MiniMaxImageT2IAdapter,
    OpenAIImageT2IAdapter,
    SiliconFlowT2IAdapter,
)
from ai.t2i.cloud_http import clamp_seed, save_image_bytes
from ai.t2i.t2i_manager import T2IAdapterFactory
from application.model_providers.catalog import adapter_catalog
from config.config_manager import ConfigManager
from config.models.api_settings import ApiConfig
from config.providers.t2i import merge_t2i_factory_kwargs
from sdk.exception.types import AppError


def _public_addrinfo(_host, port, *_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))]


def _png_bytes(color: tuple[int, int, int] = (12, 34, 56)) -> bytes:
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


def test_openai_t2i_generations_edits_and_url_transcode(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    png = _png_bytes()
    b64 = base64.b64encode(png).decode("ascii")
    post_calls: list[tuple[str, dict]] = []

    def fake_post(url: str, **kwargs):
        post_calls.append((url, kwargs))
        return _mock_response(json_data={"data": [{"b64_json": b64}]})

    monkeypatch.setattr("ai.t2i.adapters.openai_images.requests.post", fake_post)

    adapter = OpenAIImageT2IAdapter(
        api_key="sk-openai",
        base_url="https://relay.example/v1/images/generations/",
        model="gpt-image-1",
    )
    out_path = tmp_path / "out.png"
    saved = adapter.generate_image(
        "anime heroine",
        file_path=str(out_path),
        negative_prompt="blurry",
    )
    assert saved == str(out_path.resolve())
    assert out_path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
    gen_url, gen_kwargs = post_calls[0]
    assert gen_url == "https://relay.example/v1/images/generations"
    assert "response_format" not in gen_kwargs["json"]
    assert gen_kwargs["json"]["size"] == "1024x1024"
    assert "Avoid: blurry" in gen_kwargs["json"]["prompt"]

    ref1 = tmp_path / "ref1.png"
    ref2 = tmp_path / "ref2.png"
    ref1.write_bytes(png)
    ref2.write_bytes(_jpeg_bytes())
    adapter.generate_image(
        "smiling",
        file_path=str(tmp_path / "edited.png"),
        reference_image_path=str(ref1),
        last_reference_image_path=str(ref2),
        background="transparent",
    )
    edit_url, edit_kwargs = post_calls[1]
    assert edit_url == "https://relay.example/v1/images/edits"
    assert [entry[0] for entry in edit_kwargs["files"]] == ["image[]", "image[]"]
    assert edit_kwargs["data"]["background"] == "transparent"
    assert "response_format" not in edit_kwargs["data"]

    adapter.switch_model({"model": "dall-e-3"})
    assert adapter.model == "dall-e-3"
    adapter.size = "auto"

    def fake_post_url(url: str, **kwargs):
        post_calls.append((url, kwargs))
        return _mock_response(json_data={"data": [{"url": "https://cdn.example/img.jpg"}]})

    monkeypatch.setattr("ai.t2i.adapters.openai_images.requests.post", fake_post_url)
    monkeypatch.setattr("sdk.host.url_safety.socket.getaddrinfo", _public_addrinfo)
    monkeypatch.setattr(
        "ai.t2i.adapters.openai_images.requests.get",
        lambda *_args, **_kwargs: _mock_response(content=_jpeg_bytes()),
    )
    dalle_out = tmp_path / "dalle.png"
    adapter.generate_image("castle", file_path=str(dalle_out))
    assert dalle_out.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
    assert "size" not in post_calls[-1][1]["json"]


def test_openai_t2i_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(AppError) as missing_key_exc:
        OpenAIImageT2IAdapter(api_key="").generate_image("cat")
    assert missing_key_exc.value.error_code == "t2i_api_key_required"

    monkeypatch.setattr(
        "ai.t2i.adapters.openai_images.requests.post",
        lambda *_a, **_kw: _mock_response(
            status_code=400, json_data={"error": {"message": "bad size"}}
        ),
    )
    with pytest.raises(AppError) as request_exc:
        OpenAIImageT2IAdapter(api_key="sk-secret-key").generate_image("cat")
    assert request_exc.value.error_code == "t2i_request_failed"
    assert request_exc.value.error_params == {"provider": "OpenAI", "status": 400}
    assert "bad size" not in str(request_exc.value)


def test_gemini_t2i_native_and_imagen(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    b64 = base64.b64encode(_png_bytes()).decode("ascii")
    calls: list[tuple[str, dict]] = []

    def fake_post(url: str, **kwargs):
        calls.append((url, kwargs))
        return _mock_response(
            json_data={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"inlineData": {"mimeType": "image/png", "data": b64}}
                            ]
                        }
                    }
                ]
            }
        )

    monkeypatch.setattr("ai.t2i.adapters.gemini_image.requests.post", fake_post)
    adapter = GeminiImageT2IAdapter(
        api_key="gm-key",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        aspect_ratio="3:4",
        image_size="2K",
    )
    ref = tmp_path / "ref.png"
    ref.write_bytes(_png_bytes())
    out = tmp_path / "gemini.png"
    adapter.generate_image(
        "portrait", file_path=str(out), reference_image_path=str(ref)
    )
    assert out.is_file()
    req_url, req_kwargs = calls[0]
    assert (
        req_url
        == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"
    )
    assert req_kwargs["headers"]["x-goog-api-key"] == "gm-key"
    assert req_kwargs["json"]["generationConfig"]["imageConfig"] == {
        "aspectRatio": "3:4",
        "imageSize": "2K",
    }
    assert len(req_kwargs["json"]["contents"][0]["parts"]) == 2

    adapter.switch_model({"model": "imagen-3.0-generate-002"})
    with pytest.raises(AppError) as imagen_exc:
        adapter.generate_image("portrait", reference_image_path=str(ref))
    assert imagen_exc.value.error_code == "t2i_imagen_no_reference"

    monkeypatch.setattr(
        "ai.t2i.adapters.gemini_image.requests.post",
        lambda url, **kw: (
            calls.append((url, kw)),
            _mock_response(json_data={"predictions": [{"bytesBase64Encoded": b64}]}),
        )[1],
    )
    imagen_out = tmp_path / "imagen.png"
    adapter.generate_image("landscape", file_path=str(imagen_out))
    assert calls[-1][0].endswith("/models/imagen-3.0-generate-002:predict")
    assert imagen_out.is_file()

    monkeypatch.setattr(
        "ai.t2i.adapters.gemini_image.requests.post",
        lambda *_a, **_kw: _mock_response(
            json_data={
                "candidates": [
                    {"finishReason": "SAFETY", "content": {"parts": [{"text": "blocked"}]}}
                ]
            }
        ),
    )
    adapter.switch_model({"model": "gemini-2.5-flash-image"})
    with pytest.raises(AppError) as no_img_exc:
        adapter.generate_image("portrait")
    assert no_img_exc.value.error_code == "t2i_no_image_returned"
    assert "blocked" not in str(no_img_exc.value)


def test_siliconflow_t2i_and_edit_model_routing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[dict] = []

    def fake_post(url: str, **kwargs):
        calls.append({"url": url, **kwargs})
        return _mock_response(
            json_data={"images": [{"url": "https://sf.example/result.png"}]}
        )

    monkeypatch.setattr("ai.t2i.adapters.siliconflow.requests.post", fake_post)
    monkeypatch.setattr("sdk.host.url_safety.socket.getaddrinfo", _public_addrinfo)
    monkeypatch.setattr(
        "ai.t2i.adapters.siliconflow.requests.get",
        lambda *_a, **_kw: _mock_response(content=_png_bytes()),
    )

    adapter = SiliconFlowT2IAdapter(api_key="sf-key")
    out1 = tmp_path / "sf1.png"
    adapter.generate_image(
        "sunset",
        file_path=str(out1),
        negative_prompt="noise",
        seed=(2**53) - 1,
    )
    assert out1.is_file()
    t2i_payload = calls[0]["json"]
    assert t2i_payload["model"] == "Qwen/Qwen-Image"
    assert t2i_payload["image_size"] == "1024x1024"
    assert t2i_payload["negative_prompt"] == "noise"
    assert 0 <= t2i_payload["seed"] <= 9_999_999_999

    ref = tmp_path / "ref.png"
    ref.write_bytes(_png_bytes())
    out2 = tmp_path / "sf2.png"
    adapter.generate_image(
        "change outfit",
        file_path=str(out2),
        reference_image_path=str(ref),
    )
    edit_payload = calls[1]["json"]
    assert edit_payload["model"] == "Qwen/Qwen-Image-Edit-2509"
    assert "image_size" not in edit_payload
    assert "batch_size" not in edit_payload
    assert edit_payload["image"].startswith("data:image/png;base64,")

    adapter.switch_model({"model": "black-forest-labs/FLUX.1-schnell"})
    adapter.generate_image("cyberpunk", file_path=str(tmp_path / "sf3.png"))
    assert "guidance_scale" not in calls[2]["json"]


def test_doubao_and_minimax_t2i_adapters(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    png = _png_bytes()
    b64 = base64.b64encode(png).decode("ascii")
    doubao_calls: list[dict] = []

    def fake_doubao_post(url: str, **kwargs):
        doubao_calls.append({"url": url, **kwargs})
        return _mock_response(json_data={"data": [{"b64_json": b64}]})

    monkeypatch.setattr(
        "ai.t2i.adapters.doubao_seedream.requests.post", fake_doubao_post
    )
    ref = tmp_path / "ref.png"
    ref.write_bytes(png)

    doubao = DoubaoSeedreamT2IAdapter(
        api_key="ark-key", response_format="b64_json", watermark=False
    )
    out_doubao = tmp_path / "doubao.png"
    doubao.generate_image(
        "hero",
        file_path=str(out_doubao),
        reference_image_path=str(ref),
        seed=(2**53) - 1,
    )
    assert out_doubao.is_file()
    d_payload = doubao_calls[0]["json"]
    assert doubao_calls[0]["url"] == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    assert d_payload["image"][0].startswith("data:image/png;base64,")
    assert 0 <= d_payload["seed"] <= 2_147_483_647
    assert "sequential_image_generation" not in d_payload
    assert "output_format" not in d_payload

    minimax_calls: list[dict] = []

    def fake_minimax_post(url: str, **kwargs):
        minimax_calls.append({"url": url, **kwargs})
        return _mock_response(
            json_data={
                "base_resp": {"status_code": 0, "status_msg": "success"},
                "data": {"image_base64": [b64]},
            }
        )

    monkeypatch.setattr(
        "ai.t2i.adapters.minimax_image.requests.post", fake_minimax_post
    )
    minimax = MiniMaxImageT2IAdapter(
        api_key="mm-key",
        base_url="https://api.minimax.io/v1/image_generation",
        response_format="base64",
        prompt_optimizer=True,
    )
    out_mm = tmp_path / "minimax.png"
    minimax.generate_image(
        "wizard", file_path=str(out_mm), reference_image_path=str(ref), seed=12345
    )
    assert out_mm.is_file()
    mm_payload = minimax_calls[0]["json"]
    assert minimax_calls[0]["url"] == "https://api.minimax.io/v1/image_generation"
    assert mm_payload["subject_reference"][0]["type"] == "character"
    assert mm_payload["prompt_optimizer"] is True

    monkeypatch.setattr(
        "ai.t2i.adapters.minimax_image.requests.post",
        lambda *_a, **_kw: _mock_response(
            json_data={"base_resp": {"status_code": 1004, "status_msg": "invalid key"}}
        ),
    )
    with pytest.raises(AppError) as mm_exc:
        minimax.generate_image("wizard")
    assert mm_exc.value.error_code == "t2i_request_failed"
    assert mm_exc.value.error_params == {"provider": "MiniMax", "status": 1004}
    assert "invalid key" not in str(mm_exc.value)


def test_cloud_t2i_credential_reuse_catalog_and_safe_temp_save() -> None:
    api_cfg = ApiConfig(
        llm_provider="ChatGPT",
        llm_base_url="https://custom-legacy.example/v1",
        llm_api_key={
            "ChatGPT": "key-openai",
            "Gemini": "key-gemini",
            "硅基流动": "key-sf",
            "豆包": "key-doubao",
        },
        llm_base_urls={
            "Gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
            "硅基流动": "https://sf-proxy.example/v1",
        },
        t2i_extra_configs={
            "openai": {"reuse_llm_key": True, "api_key": "", "base_url": ""},
            "gemini": {"reuse_llm_key": True},
            "siliconflow": {"reuse_llm_key": True},
            "doubao": {"reuse_llm_key": False, "api_key": "explicit-ark"},
        },
    )

    openai_kw = merge_t2i_factory_kwargs(api_cfg, "OpenAI", {"api_url": "http://127.0.0.1:8188"})
    assert openai_kw["api_key"] == "key-openai"
    assert openai_kw["base_url"] == "https://custom-legacy.example/v1"

    gemini_kw = merge_t2i_factory_kwargs(api_cfg, "gemini", {})
    assert gemini_kw["api_key"] == "key-gemini"
    assert gemini_kw["base_url"] == "https://generativelanguage.googleapis.com"

    sf_kw = merge_t2i_factory_kwargs(api_cfg, "siliconflow", {})
    assert sf_kw["api_key"] == "key-sf"
    assert sf_kw["base_url"] == "https://sf-proxy.example/v1"

    doubao_kw = merge_t2i_factory_kwargs(api_cfg, "doubao", {})
    assert doubao_kw["api_key"] == "explicit-ark"
    assert doubao_kw["base_url"] == "https://ark.cn-beijing.volces.com/api/v3"

    comfy_kw = merge_t2i_factory_kwargs(api_cfg, "comfyui", {"api_url": "http://127.0.0.1:8188"})
    assert comfy_kw == {"api_url": "http://127.0.0.1:8188"}

    # Verify ConfigManager delegates and AdapterFactory filters legacy ComfyUI kwargs cleanly.
    fake_cm = ConfigManager.__new__(ConfigManager)
    fake_cm._config = SimpleNamespace(api_config=api_cfg)
    merged = fake_cm.merged_t2i_factory_kwargs("openai", {"api_url": "http://127.0.0.1:8188"})
    adapter = T2IAdapterFactory.create_adapter("openai", **merged)
    assert isinstance(adapter, OpenAIImageT2IAdapter)
    assert adapter.api_key == "key-openai"
    assert adapter.base_url == "https://custom-legacy.example/v1"

    catalog_items = {item["value"]: item for item in adapter_catalog()["t2i"]}
    for slug in ("openai", "gemini", "siliconflow", "doubao", "minimax"):
        assert slug in catalog_items
        assert catalog_items[slug]["schema"]["api_key"]["labelKey"] == "api.t2i.extra.apiKey"

    assert clamp_seed(None) is None
    assert clamp_seed(True) is None
    assert clamp_seed(-1) is None
    assert clamp_seed(42) == 42

    saved_temp = Path(save_image_bytes(_png_bytes(), None, default_name="unit_test_t2i.png"))
    try:
        assert saved_temp.parent == Path(tempfile.gettempdir()).resolve()
        assert saved_temp.is_file()
    finally:
        saved_temp.unlink(missing_ok=True)
