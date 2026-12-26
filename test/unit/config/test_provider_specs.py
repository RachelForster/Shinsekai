"""Parity and invariant tests for built-in provider specifications."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from config.providers.llm import llm_provider_requires_api_key
from config.specs import (
    ASR_COMPUTE_TYPES,
    ASR_PROVIDER_SPECS,
    ASR_WHISPER_MODEL_PRESETS,
    DEFAULT_ASR_PROVIDER,
    DEFAULT_T2I_API_URL,
    DEFAULT_T2I_PROVIDER,
    LLM_PROVIDER_SPECS,
    T2I_PROVIDER_SPECS,
    TTS_NONE_ALIASES,
    TTS_PROVIDER_SPECS,
    VISION_NON_REMOTE_PROVIDERS,
    VISION_PROVIDER_SPECS,
    VOSK_DEFAULT_MODEL_PATH,
    asr_provider_supports_whisper_model,
    get_asr_provider_spec,
    get_llm_provider_spec,
    get_t2i_provider_spec,
    get_tts_provider_spec,
    get_vision_provider_spec,
    is_remote_vision_provider,
    normalize_asr_provider_slug,
    normalize_tts_provider_slug,
)
from config.specs.sync import (
    FRONTEND_SPECS_PATH,
    build_frontend_provider_specs_payload,
    sync_provider_specs,
)
from config.providers.tts_cloud import cloud_tts_requires_api_key
from config.providers.tts_server import (
    normalize_tts_provider,
    requires_tts_work_path,
    supports_tts_work_path,
    uses_shared_tts_server_config,
)
from config.providers.vision import vision_provider_requires_api_key


def test_frontend_provider_specs_json_is_in_sync_with_python_specs() -> None:
    assert FRONTEND_SPECS_PATH.is_file()
    assert sync_provider_specs(check=True) is True
    disk_payload = json.loads(FRONTEND_SPECS_PATH.read_text(encoding="utf-8"))
    payload = build_frontend_provider_specs_payload()
    assert disk_payload == payload
    assert payload["visionNonRemoteProviders"] == list(VISION_NON_REMOTE_PROVIDERS)
    assert payload["t2iDefaults"]["defaultProvider"] == DEFAULT_T2I_PROVIDER
    assert payload["t2iDefaults"]["defaultApiUrl"] == DEFAULT_T2I_API_URL
    assert payload["asrDefaultProvider"] == DEFAULT_ASR_PROVIDER
    assert payload["asrWhisperModelPresets"] == list(ASR_WHISPER_MODEL_PRESETS)
    assert payload["asrComputeTypes"] == list(ASR_COMPUTE_TYPES)

    llm_by_id = {spec.id: spec for spec in LLM_PROVIDER_SPECS}
    for item in payload["llm"]:
        llm_spec = llm_by_id[item["id"]]
        assert item["placeholderModel"] == llm_spec.effective_placeholder_model
        assert item["placeholderModel"]
        assert item["browserCors"] == llm_spec.browser_cors

    t2i_by_id = {spec.id: spec for spec in T2I_PROVIDER_SPECS}
    for item in payload["t2i"]:
        t2i_spec = t2i_by_id[item["id"]]
        assert item["isCloud"] is t2i_spec.is_cloud

    asr_by_id = {spec.id: spec for spec in ASR_PROVIDER_SPECS}
    for item in payload["asr"]:
        asr_spec = asr_by_id[item["id"]]
        assert item["supportsWhisperModel"] is asr_spec.supports_whisper_model
        assert item["defaultModelPath"] == asr_spec.default_model_path

    spec_by_id = {spec.id: spec for spec in TTS_PROVIDER_SPECS}
    for item in payload["tts"]:
        spec = spec_by_id[item["id"]]
        assert item["isCloud"] is spec.is_cloud
        assert item["isBackendCloud"] is spec.is_backend_cloud
        assert item["isManagedCloud"] is spec.is_managed_cloud
        assert item["usesSharedServer"] is spec.uses_shared_server
        assert item["requiresWorkPath"] is spec.requires_work_path
        assert item["supportsWorkPath"] is spec.supports_work_path


def test_sync_provider_specs_writes_and_detects_drift(tmp_path: Path) -> None:
    target = tmp_path / "generatedProviderSpecs.json"
    assert sync_provider_specs(check=True, output_path=target) is False
    assert sync_provider_specs(check=False, output_path=target) is True
    assert sync_provider_specs(check=True, output_path=target) is True

    target.write_text('{"llm": []}\n', encoding="utf-8")
    assert sync_provider_specs(check=True, output_path=target) is False


def test_provider_specs_ids_aliases_and_cross_references_are_valid() -> None:
    llm_ids = [spec.id for spec in LLM_PROVIDER_SPECS]
    assert len(llm_ids) == len(set(llm_ids))
    llm_id_set = set(llm_ids)
    for spec in LLM_PROVIDER_SPECS:
        assert spec.effective_placeholder_model

    asr_ids = [spec.id for spec in ASR_PROVIDER_SPECS]
    assert len(asr_ids) == len(set(asr_ids))
    seen_asr_aliases: dict[str, str] = {}
    for spec in ASR_PROVIDER_SPECS:
        for token in (spec.id, *spec.aliases):
            low = token.strip().lower().replace("-", "_")
            assert seen_asr_aliases.get(low, spec.id) == spec.id
            seen_asr_aliases[low] = spec.id

    vision_ids = [spec.id for spec in VISION_PROVIDER_SPECS]
    assert len(vision_ids) == len(set(vision_ids))
    for spec in VISION_PROVIDER_SPECS:
        assert spec.llm_provider in llm_id_set

    t2i_ids = [spec.id for spec in T2I_PROVIDER_SPECS]
    assert len(t2i_ids) == len(set(t2i_ids))
    for spec in T2I_PROVIDER_SPECS:
        if spec.llm_provider:
            assert spec.llm_provider in llm_id_set
            assert spec.llm_key_aliases

    tts_ids = [spec.id for spec in TTS_PROVIDER_SPECS]
    assert len(tts_ids) == len(set(tts_ids))
    none_set = {token.strip().lower() for token in TTS_NONE_ALIASES}
    seen_aliases: dict[str, str] = {}
    for spec in TTS_PROVIDER_SPECS:
        if spec.llm_provider:
            if spec.id != "minimax-tts":
                assert spec.llm_provider in llm_id_set
            assert spec.llm_key_aliases
        if spec.uses_shared_server:
            assert spec.server_copy_prefix
        if spec.work_path_mode in {"required", "optional"}:
            assert spec.uses_shared_server
        for token in (spec.id, *spec.aliases):
            low = token.strip().lower()
            assert low not in none_set
            assert seen_aliases.get(low, spec.id) == spec.id
            seen_aliases[low] = spec.id


def test_capability_helpers_reflect_provider_specs() -> None:
    assert llm_provider_requires_api_key("Ollama") is False
    assert llm_provider_requires_api_key("ollama") is False
    assert llm_provider_requires_api_key("Deepseek") is True
    assert get_llm_provider_spec("") is None
    assert get_llm_provider_spec("ollama") is not None
    ollama_spec = get_llm_provider_spec("ollama")
    assert ollama_spec is not None and ollama_spec.effective_placeholder_model == "qwen2.5:7b"

    assert vision_provider_requires_api_key("ollama") is False
    assert vision_provider_requires_api_key("chatgpt") is True
    assert get_vision_provider_spec("chatgpt") is not None
    assert is_remote_vision_provider("auto") is False
    assert is_remote_vision_provider("moondream") is False
    assert is_remote_vision_provider("chatgpt") is True
    assert is_remote_vision_provider("ollama") is True
    assert is_remote_vision_provider("") is False
    assert get_t2i_provider_spec("siliconflow") is not None
    assert get_t2i_provider_spec("siliconflow").is_cloud is True  # type: ignore[union-attr]
    assert get_t2i_provider_spec("comfyui").is_cloud is False  # type: ignore[union-attr]

    assert normalize_asr_provider_slug("") == DEFAULT_ASR_PROVIDER
    assert normalize_asr_provider_slug("sherpa") == "sherpa_onnx"
    assert normalize_asr_provider_slug("sherpa-onnx") == "sherpa_onnx"
    assert normalize_asr_provider_slug("whisper") == "faster_whisper"
    assert normalize_asr_provider_slug("realtimestt") == "realtime_stt"
    assert normalize_asr_provider_slug("funasr_wss") == "funasr_wss"
    vosk_spec = get_asr_provider_spec("vosk")
    assert vosk_spec is not None and vosk_spec.default_model_path == VOSK_DEFAULT_MODEL_PATH
    assert asr_provider_supports_whisper_model("faster_whisper") is True
    assert asr_provider_supports_whisper_model("realtime_stt") is True
    assert asr_provider_supports_whisper_model("vosk") is False

    assert normalize_tts_provider("") == "none"
    assert normalize_tts_provider("不使用") == "none"
    assert normalize_tts_provider("llama-tts") == "qwen3-tts-gguf"
    assert normalize_tts_provider_slug("", default_if_empty="gpt-sovits") == "gpt-sovits"
    assert get_tts_provider_spec("none") is None
    assert get_tts_provider_spec("openai") is not None

    assert uses_shared_tts_server_config("kaggle-gpt-sovits") is True
    kaggle_spec = get_tts_provider_spec("kaggle-gpt-sovits")
    cosyvoice_spec = get_tts_provider_spec("cosyvoice")
    assert kaggle_spec is not None and kaggle_spec.is_cloud is True
    assert cosyvoice_spec is not None and cosyvoice_spec.is_cloud is True
    assert supports_tts_work_path("kaggle-gpt-sovits") is False
    assert supports_tts_work_path("gpt-sovits") is True
    assert supports_tts_work_path("qwen3-tts-gguf") is True
    assert supports_tts_work_path("siliconflow-tts") is False
    assert supports_tts_work_path("unknown-plugin") is False
    assert requires_tts_work_path("gpt-sovits") is True
    assert requires_tts_work_path("qwen3-tts-gguf") is False

    loopback_openai = SimpleNamespace(
        tts_extra_configs={"openai-tts": {"base_url": "http://127.0.0.1:8880/v1"}},
    )
    remote_openai = SimpleNamespace(
        tts_extra_configs={"openai-tts": {"base_url": "https://api.openai.com/v1"}},
    )
    assert cloud_tts_requires_api_key(loopback_openai, "openai-tts") is False
    assert cloud_tts_requires_api_key(remote_openai, "openai-tts") is True
    assert cloud_tts_requires_api_key(remote_openai, "cosyvoice") is False
    assert cloud_tts_requires_api_key(remote_openai, "siliconflow-tts") is True
