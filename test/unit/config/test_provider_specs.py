"""Parity and invariant tests for built-in provider specifications."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from config.llm_defaults import llm_provider_requires_api_key
from config.specs import (
    LLM_PROVIDER_SPECS,
    T2I_PROVIDER_SPECS,
    TTS_NONE_ALIASES,
    TTS_PROVIDER_SPECS,
    VISION_PROVIDER_SPECS,
    get_llm_provider_spec,
    get_t2i_provider_spec,
    get_tts_provider_spec,
    get_vision_provider_spec,
    normalize_tts_provider_slug,
)
from config.specs.sync import (
    FRONTEND_SPECS_PATH,
    build_frontend_provider_specs_payload,
    sync_provider_specs,
)
from config.tts_cloud_defaults import (
    MOBILE_ALLOWED_TTS_PROVIDERS,
    cloud_tts_requires_api_key,
    is_mobile_allowed_tts_provider,
)
from config.tts_provider_config import (
    normalize_tts_provider,
    requires_tts_work_path,
    supports_tts_work_path,
    uses_shared_tts_server_config,
)
from config.vision_defaults import vision_provider_requires_api_key


def test_frontend_provider_specs_json_is_in_sync_with_python_specs() -> None:
    assert FRONTEND_SPECS_PATH.is_file()
    assert sync_provider_specs(check=True) is True
    disk_payload = json.loads(FRONTEND_SPECS_PATH.read_text(encoding="utf-8"))
    assert disk_payload == build_frontend_provider_specs_payload()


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

    assert vision_provider_requires_api_key("ollama") is False
    assert vision_provider_requires_api_key("chatgpt") is True
    assert get_vision_provider_spec("chatgpt") is not None
    assert get_t2i_provider_spec("siliconflow") is not None

    assert normalize_tts_provider("") == "none"
    assert normalize_tts_provider("不使用") == "none"
    assert normalize_tts_provider("llama-tts") == "qwen3-tts-gguf"
    assert normalize_tts_provider_slug("", default_if_empty="gpt-sovits") == "gpt-sovits"
    assert get_tts_provider_spec("none") is None
    assert get_tts_provider_spec("openai") is not None

    assert uses_shared_tts_server_config("kaggle-gpt-sovits") is True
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

    assert MOBILE_ALLOWED_TTS_PROVIDERS == frozenset(
        {
            "none",
            "siliconflow-tts",
            "openai-tts",
            "qwen-tts",
            "minimax-tts",
            "fish-audio-cloud",
            "elevenlabs-tts",
        }
    )
    assert is_mobile_allowed_tts_provider("") is True
    assert is_mobile_allowed_tts_provider("none") is True
    assert is_mobile_allowed_tts_provider("siliconflow-tts") is True
    assert is_mobile_allowed_tts_provider("cosyvoice") is False
    assert is_mobile_allowed_tts_provider("kaggle-gpt-sovits") is False
    assert is_mobile_allowed_tts_provider("browser-speech") is False
    assert is_mobile_allowed_tts_provider("gpt-sovits-api") is False
