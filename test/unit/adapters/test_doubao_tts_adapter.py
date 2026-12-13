"""Unit tests for the Volcengine Doubao cloud TTS adapter."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import pytest

from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.registry import create_tts_adapter_registry

_AUDIO = b"ID3\x04\x00" + b"\x11" * 123


class _FakeResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        content: bytes = b"",
        lines: list[str] | None = None,
        headers: dict[str, str] | None = None,
        json_data: Any = None,
    ) -> None:
        self.status_code = status_code
        self.content = content
        self.headers = headers or {}
        self.text = content.decode("utf-8", errors="replace")
        self._lines = lines or []
        self._json = json_data

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def iter_content(self, chunk_size: int = 1):
        body = self.content if self.content else "\n".join(self._lines).encode("utf-8")
        for start in range(0, len(body), chunk_size):
            yield body[start : start + chunk_size]

    def json(self) -> Any:
        if self._json is None:
            raise ValueError("no json")
        return self._json


def _stream_lines(audio: bytes, *, split: int = 40) -> list[str]:
    parts = [audio[:split], audio[split:]]
    lines = [json.dumps({"code": 0, "data": base64.b64encode(part).decode("ascii")}) for part in parts]
    lines.append(json.dumps({"code": 20000000, "message": "ok", "data": None}))
    return lines


def _capture(adapter: DoubaoTtsAdapter, response: _FakeResponse) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def _fake_post(url: str, *, headers=None, json=None, **kwargs):
        calls.append({"url": url, "headers": dict(headers or {}), "json": json or {}, **kwargs})
        return response

    adapter._session.post = _fake_post  # type: ignore[method-assign]
    return calls


def test_v3_unidirectional_stream_merges_chunks_and_sends_volcengine_payload(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="volc-key", character_voices="星奈=zh_female_star")
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "application/json"}, lines=_stream_lines(_AUDIO)))

    out = adapter.generate_speech(
        "你好",
        file_path=str(tmp_path / "doubao.mp3"),
        character_name="星奈",
        voice_instruct="轻声一点",
        speed_factor=1.5,
    )

    assert out and Path(out).read_bytes() == _AUDIO
    call = calls[0]
    assert call["url"] == "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
    assert call["headers"]["X-Api-Key"] == "volc-key"
    assert call["headers"]["X-Api-Resource-Id"] == "seed-tts-2.0"
    assert "Authorization" not in call["headers"]
    req = call["json"]["req_params"]
    assert req["speaker"] == "zh_female_star"
    assert req["audio_params"] == {"format": "mp3", "sample_rate": 24000, "speech_rate": 50}
    assert json.loads(req["additions"]) == {"disable_markdown_filter": True, "context_texts": ["轻声一点"]}


def test_cloned_speaker_switches_resource_to_icl_and_respects_disabled_instructions(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", voice="S_custom01", enable_voice_instruction=False)
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/mpeg"}, content=_AUDIO))

    out = adapter.generate_speech("hi", file_path=str(tmp_path / "icl.mp3"), voice_instruct="ignored")

    assert out and Path(out).read_bytes() == _AUDIO
    assert calls[0]["headers"]["X-Api-Resource-Id"] == "seed-icl-2.0"
    assert json.loads(calls[0]["json"]["req_params"]["additions"]) == {"disable_markdown_filter": True}


def test_openai_compatible_endpoint_uses_bearer_and_speech_route(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k", base_url="https://ark.example.com/api/v3/v1", response_format="ogg_opus")
    calls = _capture(adapter, _FakeResponse(headers={"Content-Type": "audio/ogg"}, content=b"OggS" + _AUDIO))

    out = adapter.generate_speech("hi", file_path=str(tmp_path / "compat.ogg"), voice_instruct="cheerful")

    assert out and adapter.output_audio_extension == ".ogg"
    assert calls[0]["url"] == "https://ark.example.com/api/v3/v1/audio/speech"
    assert calls[0]["headers"]["Authorization"] == "Bearer k"
    assert calls[0]["json"]["response_format"] == "opus"
    assert calls[0]["json"]["instructions"] == "cheerful"


def test_http_and_stream_errors_return_none(tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k")
    _capture(adapter, _FakeResponse(status_code=401, json_data={"header": {"code": 45000010, "message": "bad key"}}))
    assert adapter.generate_speech("hi", file_path=str(tmp_path / "a.mp3")) is None

    error_lines = [json.dumps({"code": 45000000, "message": "quota exceeded"})]
    _capture(adapter, _FakeResponse(headers={"Content-Type": "application/json"}, lines=error_lines))
    assert adapter.generate_speech("hi", file_path=str(tmp_path / "b.mp3")) is None
    assert not (tmp_path / "b.mp3").exists()


def test_missing_credentials_and_legacy_app_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("DOUBAO_TTS_API_KEY", "VOLCENGINE_TTS_API_KEY", "DOUBAO_TTS_APP_ID", "DOUBAO_TTS_ACCESS_KEY"):
        monkeypatch.delenv(name, raising=False)
    adapter = DoubaoTtsAdapter()
    with pytest.raises(ValueError):
        adapter.wait_until_ready()
    assert adapter.generate_speech("hi") is None

    legacy = DoubaoTtsAdapter(app_id="app", access_key="ak")
    legacy.wait_until_ready()
    headers = legacy._build_headers("seed-tts-2.0")
    assert headers["X-Api-App-Id"] == "app"
    assert headers["X-Api-Access-Key"] == "ak"
    assert "X-Api-Key" not in headers


def test_schema_registry_and_switch_model() -> None:
    schema = DoubaoTtsAdapter.get_config_schema()
    for field in schema.values():
        label = str(field.get("label") or "")
        assert "(" not in label and "（" not in label
    assert all(isinstance(choice, str) for choice in schema["sample_rate"]["choices"])
    assert "descriptionKey" in schema["request_timeout"]
    assert create_tts_adapter_registry(include_builtins=True).get("doubao-tts") is DoubaoTtsAdapter

    adapter = DoubaoTtsAdapter(api_key="k", sample_rate="48000", character_voices="A=S_a")
    assert adapter.sample_rate == 48000
    adapter.switch_model({"model": "seed-tts-3.0", "character_name": "A"})
    assert adapter.model == "seed-tts-3.0"
    assert adapter._override_voice == "S_a"
