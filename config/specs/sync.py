"""Synchronize Python built-in provider specifications to Frontend JSON."""

from __future__ import annotations

import argparse
from collections.abc import Sequence
import json
from pathlib import Path
from typing import Any

from config.specs.tts import VOICE_DESIGN_SPECS
from config.specs import (
    ASR_COMPUTE_TYPES,
    ASR_PROVIDER_ALIASES,
    ASR_PROVIDER_SPECS,
    ASR_WHISPER_MODEL_PRESETS,
    BUILTIN_TTS_SERVER_URLS,
    DEFAULT_ASR_PROVIDER,
    DEFAULT_CLOUD_T2I_PROVIDER,
    DEFAULT_T2I_API_URL,
    DEFAULT_T2I_OUTPUT_NODE_ID,
    DEFAULT_T2I_PROMPT_NODE_ID,
    DEFAULT_T2I_PROVIDER,
    LLM_PROVIDER_SPECS,
    T2I_PROVIDER_SPECS,
    TTS_NONE_ALIASES,
    TTS_PROVIDER_ALIASES,
    TTS_PROVIDER_SPECS,
    VISION_NON_REMOTE_PROVIDERS,
    VISION_PROVIDER_SPECS,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_SPECS_PATH = (
    REPO_ROOT
    / "frontend"
    / "src"
    / "shared"
    / "config"
    / "generatedProviderSpecs.json"
)


def build_frontend_provider_specs_payload() -> dict[str, Any]:
    return {
        "llm": [
            {
                "id": spec.id,
                "defaultBaseUrl": spec.default_base_url,
                "defaultModels": list(spec.default_models),
                "placeholderModel": spec.effective_placeholder_model,
                "requiresApiKey": spec.requires_api_key,
                "browserCors": spec.browser_cors,
                "dropRepetitionPenalty": spec.drop_repetition_penalty,
                "dropFrequencyPresenceOnReasoning": spec.drop_frequency_presence_on_reasoning,
                "label": spec.label,
                "labelKey": spec.label_key,
                "standaloneLabelKey": spec.standalone_label_key,
                "supportsFlexServiceTier": spec.supports_flex_service_tier,
            }
            for spec in LLM_PROVIDER_SPECS
        ],
        "vision": [
            {
                "id": spec.id,
                "llmProvider": spec.llm_provider,
                "defaultModel": spec.default_model,
                "requiresApiKey": spec.requires_api_key,
            }
            for spec in VISION_PROVIDER_SPECS
        ],
        "visionNonRemoteProviders": list(VISION_NON_REMOTE_PROVIDERS),
        "t2i": [
            {
                "id": spec.id,
                "kind": spec.kind,
                "isCloud": spec.is_cloud,
                "catalogLabel": spec.catalog_label,
                "label": spec.label,
                "labelKey": spec.label_key,
                "defaultBaseUrl": spec.default_base_url,
                "defaultModel": spec.default_model,
                "llmProvider": spec.llm_provider,
                "llmKeyAliases": list(spec.llm_key_aliases),
                "inheritsLlmBaseUrl": spec.inherits_llm_base_url,
            }
            for spec in T2I_PROVIDER_SPECS
        ],
        "t2iDefaults": {
            "defaultProvider": DEFAULT_T2I_PROVIDER,
            "defaultCloudProvider": DEFAULT_CLOUD_T2I_PROVIDER,
            "defaultApiUrl": DEFAULT_T2I_API_URL,
            "defaultPromptNodeId": DEFAULT_T2I_PROMPT_NODE_ID,
            "defaultOutputNodeId": DEFAULT_T2I_OUTPUT_NODE_ID,
        },
        "voiceDesign": [
            {
                "id": spec.id,
                "label": spec.voice_design.label or spec.catalog_label,
                "kind": spec.voice_design.kind,
                "models": list(spec.voice_design.models),
                "languages": list(spec.voice_design.languages),
                "maxDescription": spec.voice_design.max_description,
                "minDescription": spec.voice_design.min_description,
                "minText": spec.voice_design.min_text,
                "maxText": spec.voice_design.max_text,
                "maxPreviews": spec.voice_design.max_previews,
            }
            for spec in VOICE_DESIGN_SPECS
            if spec.voice_design
        ],
        "tts": [
            {
                "id": spec.id,
                "transportKind": spec.transport_kind,
                "workPathMode": spec.work_path_mode,
                "isCloud": spec.is_cloud,
                "isBackendCloud": spec.is_backend_cloud,
                "isManagedCloud": spec.is_managed_cloud,
                "usesSharedServer": spec.uses_shared_server,
                "requiresWorkPath": spec.requires_work_path,
                "supportsWorkPath": spec.supports_work_path,
                "labelKey": spec.label_key,
                "inSelectOptions": spec.in_select_options,
                "aliases": list(spec.aliases),
                "defaultServerUrl": spec.default_server_url,
                "defaultCloudBaseUrl": spec.default_cloud_base_url,
                "defaultModel": spec.default_model,
                "llmProvider": spec.llm_provider,
                "llmKeyAliases": list(spec.llm_key_aliases),
                "inheritsLlmBaseUrl": spec.inherits_llm_base_url,
                "allowLoopbackWithoutApiKey": spec.allow_loopback_without_api_key,
                "serverCopyPrefix": spec.server_copy_prefix,
                "pathDisabledReasonKey": spec.path_disabled_reason_key,
                "knownModels": list(spec.known_models),
                "modelProbe": spec.model_probe,
            }
            for spec in TTS_PROVIDER_SPECS
        ],
        "ttsNoneAliases": list(TTS_NONE_ALIASES),
        "ttsAliases": dict(sorted(TTS_PROVIDER_ALIASES.items())),
        "ttsBuiltinServerUrls": sorted(BUILTIN_TTS_SERVER_URLS),
        "asr": [
            {
                "id": spec.id,
                "label": spec.label,
                "aliases": list(spec.aliases),
                "supportsWhisperModel": spec.supports_whisper_model,
                "defaultModelPath": spec.default_model_path,
            }
            for spec in ASR_PROVIDER_SPECS
        ],
        "asrDefaultProvider": DEFAULT_ASR_PROVIDER,
        "asrAliases": dict(sorted(ASR_PROVIDER_ALIASES.items())),
        "asrWhisperModelPresets": list(ASR_WHISPER_MODEL_PRESETS),
        "asrComputeTypes": list(ASR_COMPUTE_TYPES),
    }


def render_provider_specs_json() -> str:
    payload = build_frontend_provider_specs_payload()
    return json.dumps(payload, ensure_ascii=False, indent=2) + "\n"


def sync_provider_specs(
    *,
    check: bool = False,
    output_path: Path | None = None,
) -> bool:
    target = output_path or FRONTEND_SPECS_PATH
    rendered = render_provider_specs_json()
    if check:
        if not target.is_file():
            return False
        current = target.read_text(encoding="utf-8").replace("\r\n", "\n")
        return current == rendered
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(rendered.replace("\r\n", "\n").encode("utf-8"))
    return True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate or verify frontend provider specs JSON from Python specs.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Exit non-zero if generatedProviderSpecs.json is out of sync with config/specs.",
    )
    args = parser.parse_args(argv)
    ok = sync_provider_specs(check=args.check)
    if not ok:
        raise SystemExit(
            f"{FRONTEND_SPECS_PATH} is out of sync with config/specs; "
            "run: python -m config.specs.sync"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
