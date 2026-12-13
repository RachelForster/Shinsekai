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
from config.providers.tts_cloud import cloud_tts_requires_api_key, merge_tts_factory_kwargs, resolve_cloud_tts_api_key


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
        llm_provider="豆包",
        llm_api_key={"豆包": "ark-llm-key", "Doubao": "ark-llm-key"},
        llm_model={"豆包": "doubao-seed-1.6"},
        tts_provider="doubao-tts",
        tts_extra_configs={"doubao-tts": {"api_key": "", **extra}},
    )


def test_ark_llm_key_is_never_sent_as_the_speech_key() -> None:
    # The Ark LLM key does not authenticate openspeech, so it must never be inherited, even when reuse is requested.
    for extra in ({}, {"reuse_llm_key": True}):
        api = _doubao_api(**extra)
        assert resolve_cloud_tts_api_key(api, "doubao-tts") == ""
        assert cloud_tts_requires_api_key(api, "doubao-tts") is True
        assert not merge_tts_factory_kwargs(api, "doubao-tts", {}).get("api_key")

    explicit = _doubao_api(api_key="speech-key")
    assert resolve_cloud_tts_api_key(explicit, "doubao-tts") == "speech-key"
    assert merge_tts_factory_kwargs(explicit, "doubao-tts", {})["api_key"] == "speech-key"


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


def test_schema_has_single_key_auth_and_localized_fields() -> None:
    schema = DoubaoTtsAdapter.get_config_schema()
    assert not {"app_id", "access_key", "reuse_llm_key"} & set(schema)
    assert schema["sample_rate"]["labelKey"] == "api.tts.cloud.extra.sampleRate"
