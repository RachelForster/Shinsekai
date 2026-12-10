"""Unit tests verifying clean separation of Fish Audio Cloud, Local GGUF, and Local Server."""

from __future__ import annotations

from ai.tts.adapters.fish_audio_cloud import FishAudioCloudAdapter
from ai.tts.adapters.fish_audio_gguf import FishAudioGgufAdapter
from ai.tts.adapters.fish_audio_local import FishAudioLocalAdapter
from ai.tts.registry import create_tts_adapter
from config.models.api_settings import ApiConfig
from config.providers.tts_server import (
    FISH_AUDIO_GGUF_DEFAULT_URL,
    FISH_AUDIO_LOCAL_DEFAULT_URL,
    normalize_tts_provider,
    resolve_legacy_fish_audio_provider,
    resolve_tts_server_url_for_config,
    resolve_tts_work_path_for_config,
    tts_server_url_or_default,
)


def test_split_fish_audio_schemas_have_no_cross_mode_bleed() -> None:
    cloud_fields = set(FishAudioCloudAdapter.get_config_schema())
    gguf_fields = set(FishAudioGgufAdapter.get_config_schema())
    local_fields = set(FishAudioLocalAdapter.get_config_schema())

    # Cloud schema must contain only cloud API / voice parameters.
    assert "api_key" in cloud_fields
    assert "reference_id" in cloud_fields
    assert cloud_fields.isdisjoint(
        {
            "backend",
            "model_path",
            "mmproj_path",
            "llama_server_path",
            "n_gpu_layers",
            "ctx_size",
            "fish_speech_dir",
            "llama_checkpoint_path",
            "decoder_checkpoint_path",
            "python_path",
            "compile_model",
            "half_precision",
        }
    )

    # Local GGUF schema must contain only llama.cpp GGUF parameters.
    assert {"model_path", "mmproj_path", "llama_server_path", "n_gpu_layers", "ctx_size"}.issubset(
        gguf_fields
    )
    assert gguf_fields.isdisjoint(
        {"api_key", "fish_speech_dir", "python_path", "compile_model", "half_precision"}
    )

    # Local fish-speech server schema must contain only local server / checkpoint parameters.
    assert {"llama_checkpoint_path", "decoder_checkpoint_path", "python_path", "compile_model"}.issubset(
        local_fields
    )
    assert local_fields.isdisjoint({"api_key", "model_path", "mmproj_path", "llama_server_path"})


def test_legacy_fish_audio_s2_pro_migration_and_runtime_routing(monkeypatch) -> None:
    assert normalize_tts_provider("fish-audio-s2-pro") == "fish-audio-cloud"
    assert normalize_tts_provider("fish-audio-s2-pro-gguf") == "fish-audio-gguf"
    assert normalize_tts_provider("fish-audio-s2-pro-local") == "fish-audio-local"

    assert resolve_legacy_fish_audio_provider({}) == "fish-audio-cloud"
    assert resolve_legacy_fish_audio_provider({"backend": "llama-cpp"}) == "fish-audio-gguf"
    assert resolve_legacy_fish_audio_provider({"model_path": "models/s2-pro.gguf"}) == "fish-audio-gguf"
    assert resolve_legacy_fish_audio_provider({"fish_speech_dir": "/opt/fish-speech"}) == "fish-audio-local"
    assert resolve_legacy_fish_audio_provider({"base_url": "http://127.0.0.1:8080"}) == "fish-audio-local"

    gguf_api = ApiConfig.model_validate(
        {
            "tts_provider": "fish-audio-s2-pro",
            "tts_extra_configs": {"fish-audio-s2-pro": {"backend": "gguf", "model_path": "x.gguf"}},
        }
    )
    assert gguf_api.tts_provider == "fish-audio-gguf"
    assert gguf_api.tts_extra_configs["fish-audio-gguf"]["model_path"] == "x.gguf"

    local_api = ApiConfig.model_validate(
        {
            "tts_provider": "fish-audio-s2-pro",
            "tts_extra_configs": {
                "fish-audio-s2-pro": {"fish_speech_dir": "C:/fish-speech", "compile_model": True}
            },
        }
    )
    assert local_api.tts_provider == "fish-audio-local"
    assert local_api.gpt_sovits_api_path == "C:/fish-speech"
    assert local_api.tts_extra_configs["fish-audio-local"]["compile_model"] is True

    cloud_api = ApiConfig.model_validate(
        {
            "tts_provider": "fish-audio-s2-pro",
            "tts_extra_configs": {"fish-audio-s2-pro": {"api_key": "sk-fish"}},
        }
    )
    assert cloud_api.tts_provider == "fish-audio-cloud"
    assert cloud_api.tts_extra_configs["fish-audio-cloud"]["api_key"] == "sk-fish"

    assert isinstance(create_tts_adapter("fish-audio-s2-pro", wait_until_ready=False, api_key="k"), FishAudioCloudAdapter)
    assert isinstance(
        create_tts_adapter(
            "fish-audio-s2-pro",
            wait_until_ready=False,
            backend="llama-cpp",
            base_url="http://remote-gguf.example:9882",
        ),
        FishAudioGgufAdapter,
    )
    monkeypatch.setattr(FishAudioLocalAdapter, "_start_server_process", lambda self: None)
    assert isinstance(
        create_tts_adapter("fish-audio-s2-pro", wait_until_ready=False, base_url="http://127.0.0.1:8080"),
        FishAudioLocalAdapter,
    )


def test_split_local_fish_audio_default_urls() -> None:
    assert tts_server_url_or_default("fish-audio-gguf", "") == FISH_AUDIO_GGUF_DEFAULT_URL
    assert tts_server_url_or_default("fish-audio-gguf", "http://127.0.0.1:9880") == FISH_AUDIO_GGUF_DEFAULT_URL
    assert tts_server_url_or_default("fish-audio-local", "") == FISH_AUDIO_LOCAL_DEFAULT_URL
    assert tts_server_url_or_default("fish-audio-local", "http://127.0.0.1:9880") == FISH_AUDIO_LOCAL_DEFAULT_URL


def test_fish_audio_cloud_schema_labels_clean_and_define_tooltips() -> None:
    schema = FishAudioCloudAdapter.get_config_schema()
    for field in schema.values():
        label = str(field.get("label") or "")
        assert "(" not in label
        assert "（" not in label
    expected_desc_keys = {
        "model": "ops.api.tts.fishAudio.extra.modelDesc",
        "reference_id": "ops.api.tts.fishAudio.extra.referenceIdDesc",
        "character_reference_ids": "ops.api.tts.fishAudio.extra.characterReferenceIdsDesc",
        "enable_inline_tags": "ops.api.tts.fishAudio.extra.enableInlineTagsDesc",
        "latency": "ops.api.tts.fishAudio.extra.latencyDesc",
        "chunk_length": "ops.api.tts.fishAudio.extra.chunkLengthDesc",
        "temperature": "ops.api.tts.fishAudio.extra.temperatureDesc",
        "top_p": "ops.api.tts.fishAudio.extra.topPDesc",
        "normalize": "ops.api.tts.fishAudio.extra.normalizeDesc",
        "request_timeout": "ops.api.tts.fishAudio.extra.requestTimeoutDesc",
    }
    for key, desc_key in expected_desc_keys.items():
        assert schema[key].get("descriptionKey") == desc_key


def test_fish_audio_local_and_gguf_configs_stay_isolated() -> None:
    api = ApiConfig.model_validate(
        {
            "tts_provider": "fish-audio-local",
            "gpt_sovits_url": "http://127.0.0.1:18080",
            "gpt_sovits_api_path": "D:/fish-speech",
        }
    )
    assert api.tts_server_urls["fish-audio-local"] == "http://127.0.0.1:18080"
    assert api.tts_work_paths["fish-audio-local"] == "D:/fish-speech"
    assert resolve_tts_server_url_for_config(api, "fish-audio-gguf") == FISH_AUDIO_GGUF_DEFAULT_URL
    assert resolve_tts_work_path_for_config(api, "fish-audio-gguf") == ""


def test_legacy_fish_audio_remote_lan_endpoint_migrates_to_local() -> None:
    assert resolve_legacy_fish_audio_provider({"base_url": "http://192.168.1.20:8080"}) == "fish-audio-local"
    assert resolve_legacy_fish_audio_provider({"base_url": "https://api.fish.audio"}) == "fish-audio-cloud"
    assert (
        resolve_legacy_fish_audio_provider({"base_url": "https://selfhosted.example/tts?ref=api.fish.audio"})
        == "fish-audio-local"
    )

    migrated = ApiConfig.model_validate(
        {
            "tts_provider": "fish-audio-s2-pro",
            "tts_extra_configs": {"fish-audio-s2-pro": {"base_url": "http://192.168.1.20:8080"}},
        }
    )
    assert migrated.tts_provider == "fish-audio-local"
    assert migrated.gpt_sovits_url == "http://192.168.1.20:8080"
