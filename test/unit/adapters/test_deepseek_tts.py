"""DeepSeek HTTP speech contract, including settings and metering."""

from io import BytesIO
import json
from pathlib import Path
import wave

import pytest
import requests

from ai.tts.adapters.deepseek_tts import DeepSeekTtsAdapter
from ai.tts.registry import create_tts_adapter_registry
from ai.tts.usage_metering import meter_tts_adapter
from config.models.api_settings import ApiConfig
from config.providers.tts_cloud import merge_tts_factory_kwargs
from config.specs import TTS_PROVIDER_SPECS
from frontend_bridge_core.config import _validate_api_config_for_save
from sdk.exception.types import AppError


def test_tts_field_describes_selectable_providers_without_changing_default() -> None:
    field = ApiConfig.model_json_schema()["properties"]["tts_provider"]
    assert field["default"] == "gpt-sovits"
    assert field["description"].startswith("TTS 提供器: ")
    choices = field["description"].split(": ", 1)[1].split(" / ")
    assert choices[-1] == "none（不使用语音合成）"
    assert set(choices[:-1]) == {spec.id for spec in TTS_PROVIDER_SPECS if spec.in_select_options}
    for spec in TTS_PROVIDER_SPECS:
        assert spec.billable_characters("汉A") == (3 if spec.id == "deepseek-tts" else 2)


def test_deepseek_cloud_config_and_audio(monkeypatch, tmp_path: Path) -> None:
    api = ApiConfig(
        tts_provider="deepseek-tts",
        llm_api_key={"Deepseek": "test-key"},
        llm_model={"Deepseek": "deepseek-chat"},
        tts_extra_configs={"deepseek-tts": {"character_voices": "Alice=tide", "filter_markdown": False}},
    )
    _validate_api_config_for_save(api)
    assert api.tts_provider == "deepseek-tts"
    factory = create_tts_adapter_registry().get(api.tts_provider)
    assert factory is DeepSeekTtsAdapter
    adapter = factory(**merge_tts_factory_kwargs(api, api.tts_provider, {}))
    events = []
    monkeypatch.setattr("ai.tts.usage_metering.report_usage", events.append)
    meter_tts_adapter(adapter, api.tts_provider)
    out = BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", ""))
        wav.writeframes(bytes(480))

    def post(url, **kwargs):
        assert url == "https://api.deepseek.com/v1/tools/tts"
        assert kwargs["headers"]["Authorization"] == "Bearer test-key"
        assert json.loads(kwargs["data"]) == {
            "text": "你好!", "voice_id": "tide", "format": "wav", "filter_markdown": False,
        }
        response = requests.Response()
        response.status_code = 200
        response._content = out.getvalue()
        response._content_consumed = True
        return response

    monkeypatch.setattr(adapter._session, "post", post)
    dest = tmp_path / "speech.wav"
    assert adapter.generate_speech(" 你好! ", str(dest), character_name="alice", speed_factor=2) == str(dest)
    assert dest.read_bytes() == out.getvalue()
    assert [event.characters for event in events] == [5]
    api.tts_extra_configs[api.tts_provider]["reuse_llm_key"] = False
    with pytest.raises(AppError) as exc:
        _validate_api_config_for_save(api)
    assert exc.value.error_code == "tts_cloud_api_key_required"


def test_deepseek_limits_and_interrupted_response(monkeypatch, tmp_path: Path) -> None:
    adapter = DeepSeekTtsAdapter(api_key="test")
    dest = tmp_path / "failed.wav"
    calls = []

    def interrupted(url, **kwargs):
        calls.append(json.loads(kwargs["data"]))
        raise requests.exceptions.ChunkedEncodingError()

    monkeypatch.setattr(adapter._session, "post", interrupted)
    for text in (" ", "汉" * 5001, "a" * 10001):
        assert adapter.generate_speech(text, str(dest)) is None
    assert adapter.generate_speech("hi", str(dest), voice="invalid") is None
    assert not calls
    assert adapter.generate_speech("汉" * 5000, str(dest)) is None
    assert calls[0]["voice_id"] == "stella"
    assert calls[0]["filter_markdown"] is True
    assert not dest.exists()
