"""Credential, size-limit, and log-redaction guarantees of the Doubao cloud TTS adapter."""

from __future__ import annotations

import base64
import json
import logging
from pathlib import Path

import pytest

from ai.tts.adapters import doubao_tts
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from config.models.api_settings import ApiConfig
from config.providers.tts_cloud import (
    cloud_tts_requires_api_key,
    has_alternate_cloud_tts_credentials,
    merge_tts_factory_kwargs,
)
from frontend_bridge_core.config import _validate_api_config_for_save


class _Response:
    def __init__(self, *, status_code: int = 200, body: bytes = b"", content_type: str = "application/json") -> None:
        self.status_code = status_code
        self.headers = {"Content-Type": content_type}
        self._body = body
        self.text = body.decode("utf-8", errors="replace")

    def __enter__(self) -> _Response:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def iter_content(self, chunk_size: int = 1):
        for start in range(0, len(self._body), chunk_size):
            yield self._body[start : start + chunk_size]

    def json(self):
        return json.loads(self._body)


def _serve(adapter: DoubaoTtsAdapter, response: _Response) -> None:
    adapter._session.post = lambda *_args, **_kwargs: response  # type: ignore[method-assign]


def _doubao_api(**extra: object) -> ApiConfig:
    return ApiConfig(
        llm_provider="Deepseek",
        llm_api_key={"Deepseek": "sk-ds"},
        llm_model={"Deepseek": "deepseek-chat"},
        tts_provider="doubao-tts",
        tts_extra_configs={"doubao-tts": {"reuse_llm_key": False, "api_key": "", **extra}},
    )


def test_complete_app_id_and_access_key_pair_satisfies_credential_checks() -> None:
    legacy = _doubao_api(app_id="app", access_key="ak")
    assert has_alternate_cloud_tts_credentials(legacy, "doubao-tts") is True
    assert cloud_tts_requires_api_key(legacy, "doubao-tts") is False
    _validate_api_config_for_save(legacy)
    kwargs = merge_tts_factory_kwargs(legacy, "doubao-tts", {})
    assert kwargs["app_id"] == "app" and kwargs["access_key"] == "ak"

    half = _doubao_api(app_id="app", access_key=" ")
    assert cloud_tts_requires_api_key(half, "doubao-tts") is True
    assert has_alternate_cloud_tts_credentials(_doubao_api(app_id="app"), "openai-tts") is False


def test_oversized_audio_body_is_rejected(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(doubao_tts, "MAX_CLOUD_AUDIO_BYTES", 64)
    adapter = DoubaoTtsAdapter(api_key="k")
    _serve(adapter, _Response(body=b"ID3" + b"\x00" * 200, content_type="audio/mpeg"))

    assert adapter.generate_speech("hi", file_path=str(tmp_path / "big.mp3")) is None
    assert not (tmp_path / "big.mp3").exists()


def test_decoded_stream_total_is_capped(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(doubao_tts, "MAX_CLOUD_AUDIO_BYTES", 64)
    chunk = base64.b64encode(b"\x11" * 40).decode("ascii")
    lines = [json.dumps({"code": 0, "data": chunk}) for _ in range(3)]
    adapter = DoubaoTtsAdapter(api_key="k")
    _serve(adapter, _Response(body="\n".join(lines).encode("utf-8")))

    assert adapter.generate_speech("hi", file_path=str(tmp_path / "stream.mp3")) is None


def test_raw_stream_is_capped_even_without_newlines(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(doubao_tts, "_MAX_RAW_STREAM_BYTES", 128)
    adapter = DoubaoTtsAdapter(api_key="k")
    _serve(adapter, _Response(body=b"x" * 1024))

    assert adapter.generate_speech("hi", file_path=str(tmp_path / "raw.mp3")) is None


def test_provider_messages_never_reach_logs(caplog: pytest.LogCaptureFixture, tmp_path: Path) -> None:
    adapter = DoubaoTtsAdapter(api_key="k")
    caplog.set_level(logging.DEBUG)

    http_error = json.dumps({"header": {"code": 45000010, "message": "echo: SECRET LINE"}}).encode("utf-8")
    _serve(adapter, _Response(status_code=401, body=http_error))
    assert adapter.generate_speech("SECRET LINE", file_path=str(tmp_path / "a.mp3")) is None

    stream_error = json.dumps({"code": 45000000, "message": "echo: SECRET LINE"}).encode("utf-8")
    _serve(adapter, _Response(body=stream_error))
    assert adapter.generate_speech("SECRET LINE", file_path=str(tmp_path / "b.mp3")) is None

    assert "SECRET LINE" not in caplog.text
    assert "45000000" in caplog.text


def test_new_schema_fields_are_localized() -> None:
    schema = DoubaoTtsAdapter.get_config_schema()
    assert schema["app_id"]["labelKey"] == "api.tts.cloud.extra.appId"
    assert schema["access_key"]["labelKey"] == "api.tts.cloud.extra.accessKey"
    assert schema["sample_rate"]["labelKey"] == "api.tts.cloud.extra.sampleRate"
