"""Which Doubao voice models an API key and voice can use, and the settings that follow the model."""

from __future__ import annotations

from typing import Any

import pytest

from ai.tts.adapters.doubao_seed_tts3 import TTS3_MODEL_PREFIXES
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from ai.tts.adapters.doubao_tts_schema import doubao_tts_config_schema
from ai.tts.model_listing import probe_tts_models
from application.model_providers.list_tts_models import list_tts_models
from config.models import ApiConfig
from config.specs import get_tts_provider_spec
from sdk.exception import AppError


def _recording_adapter(monkeypatch: pytest.MonkeyPatch, **kwargs: Any) -> tuple[DoubaoTtsAdapter, list[tuple]]:
    adapter = DoubaoTtsAdapter(**kwargs)
    calls: list[tuple] = []

    def fake_v2(text, voice, resource_id, speed, instruct, **_kw):
        calls.append(("v2", text, voice, resource_id))
        return (b"audio" if resource_id == "seed-icl-2.0" else None), None

    def fake_tts3(text, voice, model, speed, inline_tags):
        calls.append(("tts3", text, voice, model))
        return b"audio", None

    monkeypatch.setattr(adapter, "_request_v2", fake_v2)
    monkeypatch.setattr(adapter, "_request_tts3", fake_tts3)
    return adapter, calls


def test_probe_model_asks_each_api_with_the_model_as_given(monkeypatch: pytest.MonkeyPatch) -> None:
    adapter, calls = _recording_adapter(monkeypatch, api_key="volc-key", voice="S_voice")

    assert adapter.probe_model("doubao-seed-tts-3.0") is True
    assert adapter.probe_model("seed-icl-2.0") is True
    # A cloned voice on an official resource is not moved to the clone resource: it is what is asked.
    assert adapter.probe_model("seed-tts-2.0") is False

    assert [call[0] for call in calls] == ["tts3", "v2", "v2"]
    assert [call[3] for call in calls] == ["doubao-seed-tts-3.0", "seed-icl-2.0", "seed-tts-2.0"]
    assert {call[2] for call in calls} == {"S_voice"}
    assert all(len(call[1]) == 1 for call in calls)


def test_probe_model_sends_nothing_without_a_key_or_model(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DOUBAO_TTS_API_KEY", raising=False)
    adapter, calls = _recording_adapter(monkeypatch, api_key="", voice="S_voice")
    assert adapter.probe_model("seed-icl-2.0") is False
    keyed, keyed_calls = _recording_adapter(monkeypatch, api_key="volc-key", voice="S_voice")
    assert keyed.probe_model("  ") is False
    assert calls == [] and keyed_calls == []


def test_probe_tts_models_keeps_the_usable_known_models_in_spec_order(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, str]] = []

    def fake_probe(self: DoubaoTtsAdapter, model: str, voice: str = "") -> bool:
        seen.append((self.voice, model))
        return model in {"seed-icl-2.0", "doubao-seed-tts-3.0"}

    monkeypatch.setattr(DoubaoTtsAdapter, "probe_model", fake_probe)

    usable = probe_tts_models("doubao", {"api_key": "volc-key", "voice": "S_voice"})

    assert usable == ["doubao-seed-tts-3.0", "seed-icl-2.0"]
    spec = get_tts_provider_spec("doubao-tts")
    assert spec is not None
    assert sorted(model for _voice, model in seen) == sorted(spec.known_models)
    assert {voice for voice, _model in seen} == {"S_voice"}


def test_probe_tts_models_refuses_without_a_key_or_for_providers_it_cannot_check() -> None:
    with pytest.raises(AppError) as missing_key:
        probe_tts_models("doubao-tts", {"voice": "S_voice"})
    assert missing_key.value.error_code == "tts_api_key_required"

    with pytest.raises(AppError) as unsupported:
        probe_tts_models("minimax-tts", {"api_key": "key"})
    assert unsupported.value.error_code == "tts_models_unsupported"
    assert unsupported.value.error_params == {"provider": "minimax-tts"}


def test_list_tts_models_fills_values_left_empty_from_the_saved_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    configs: list[dict[str, Any]] = []

    def fake_probe(provider: str, config: dict[str, Any]) -> list[str]:
        configs.append(dict(config))
        return ["seed-icl-2.0"]

    monkeypatch.setattr("application.model_providers.list_tts_models.probe_tts_models", fake_probe)
    saved = ApiConfig(tts_extra_configs={"doubao-tts": {"api_key": "saved-key", "voice": "S_saved"}})

    options = list_tts_models(
        {"provider": "doubao-tts", "config": {"api_key": "", "voice": "S_draft", "model": None}}, saved
    )

    assert options == [{"id": "seed-icl-2.0", "tags": []}]
    assert configs[0]["api_key"] == "saved-key"
    assert configs[0]["voice"] == "S_draft"
    assert list_tts_models({"provider": "doubao-tts", "config": "not a mapping"}) == [{"id": "seed-icl-2.0", "tags": []}]
    assert configs[1] == {}


def test_each_advanced_setting_shows_only_for_the_models_that_use_it() -> None:
    schema = doubao_tts_config_schema()
    on_3 = {"field": "model", "prefixes": list(TTS3_MODEL_PREFIXES)}
    off_3 = {"field": "model", "notPrefixes": list(TTS3_MODEL_PREFIXES)}

    tts3_only = {key for key, field in schema.items() if field.get("visibleWhen") == on_3}
    assert tts3_only == {key for key in schema if key.startswith("tts3_")}
    assert all(schema[key].get("section") == "advanced" for key in tts3_only)
    # 3.0 has its own fixed address: the endpoint setting is only for 1.0/2.0.
    assert schema["base_url"]["visibleWhen"] == off_3
    for_all = {key for key, field in schema.items() if "visibleWhen" not in field}
    assert for_all == set(schema) - tts3_only - {"base_url"}
