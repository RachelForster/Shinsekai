"""Secret-free capability inspection for the host AI HTTP gateway."""

from __future__ import annotations

from typing import Any

from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from config.providers.llm import llm_provider_requires_api_key
from config.providers.t2i import is_cloud_t2i_provider
from config.providers.tts_cloud import cloud_tts_requires_api_key, is_cloud_tts_provider
from config.specs.tts import get_tts_provider_spec, normalize_tts_provider_slug


def _api_config_of(config: Any) -> Any:
    return getattr(getattr(config, "config", None), "api_config", None)


def _system_config_of(config: Any) -> Any:
    return getattr(getattr(config, "config", None), "system_config", None)


def _probe_llm_capabilities(config: Any) -> tuple[dict[str, Any], bool]:
    llm_provider = ""
    llm_model = ""
    base_url = ""
    api_key = ""
    getter = getattr(config, "get_llm_api_config", None)
    if callable(getter):
        llm_provider, llm_model, base_url, api_key = getter()
    provider = str(llm_provider or "").strip()
    model = str(llm_model or "").strip()
    requires_key = llm_provider_requires_api_key(provider) if provider else True
    available = bool(provider) and (bool(str(api_key or "").strip()) or not requires_key)

    native_vision = False
    if available:
        try:
            from ai.llm.adapter_factory import LLMAdapterFactory

            merger = getattr(config, "merged_llm_factory_kwargs", None)
            base_kwargs = {
                "llm_provider": provider,
                "api_key": api_key,
                "base_url": base_url,
                "model": model,
            }
            kwargs = merger(provider, base_kwargs) if callable(merger) else base_kwargs
            adapter = LLMAdapterFactory.create_adapter(**kwargs)
            native_vision = bool(getattr(adapter, "supports_native_vision", False))
        except Exception:
            native_vision = False

    return (
        {
            "available": available,
            "provider": provider,
            "model": model,
            "streaming": True,
            "supportsNativeVision": native_vision,
        },
        native_vision,
    )


def _probe_tts_capabilities(config: Any, api_config: Any, system_config: Any) -> dict[str, Any]:
    url = ""
    work_path = ""
    raw_provider = ""
    getter = getattr(config, "get_gpt_sovits_config", None)
    if callable(getter):
        url, work_path, raw_provider = getter()
    provider = str(raw_provider or "").strip()
    if provider.casefold() == "none":
        provider = ""

    voice_lang = str(getattr(system_config, "voice_language", "") or "ja").strip() or "ja"
    if not provider:
        return {
            "available": False,
            "provider": "",
            "isCloud": False,
            "requiresRefAudio": True,
            "supportsVoiceInstruction": False,
            "voiceLanguage": voice_lang,
        }

    is_cloud = is_cloud_tts_provider(provider)
    merger = getattr(config, "merged_tts_factory_kwargs", None)
    base_kwargs = {"gpt_sovits_work_path": work_path, "tts_server_url": url}
    factory_kwargs = merger(provider, base_kwargs) if callable(merger) else base_kwargs
    needs_key = cloud_tts_requires_api_key(
        api_config,
        provider,
        base_url=str(factory_kwargs.get("base_url") or ""),
    )
    available = (not needs_key) or bool(str(factory_kwargs.get("api_key") or "").strip())

    provider_slug = normalize_tts_provider_slug(provider, default_if_empty="")
    provider_spec = get_tts_provider_spec(provider)
    requires_ref_audio = not is_cloud
    supports_voice_instruction = False
    try:
        from ai.tts.registry import get_tts_adapter_registry

        tts_registry = get_tts_adapter_registry()
        reg = (
            (tts_registry.get_registration(provider_slug) if provider_slug else None)
            or tts_registry.get_registration(provider)
        )
        if reg is not None:
            cls = reg.resolve_class()
            raw_req = getattr(cls, "requires_ref_audio", None)
            if isinstance(raw_req, bool):
                requires_ref_audio = raw_req
            elif isinstance(raw_req, property) and provider_slug == "qwen3-tts-gguf":
                requires_ref_audio = not bool(
                    str(factory_kwargs.get("override_voice") or factory_kwargs.get("voice") or "").strip()
                )
            raw_inst = getattr(cls, "supports_voice_instruction", None)
            if isinstance(raw_inst, bool):
                supports_voice_instruction = raw_inst
            elif isinstance(raw_inst, property):
                if provider_slug == "qwen3-tts-gguf":
                    supports_voice_instruction = bool(
                        factory_kwargs.get("enable_voice_instruction", False)
                    )
                elif provider_slug == "openai-tts":
                    model_name = str(
                        factory_kwargs.get("model")
                        or (provider_spec.default_model if provider_spec else "")
                    ).strip().lower()
                    supports_voice_instruction = bool(
                        factory_kwargs.get("enable_voice_instruction", False)
                    ) and ("tts-1" not in model_name)
    except Exception:
        pass

    return {
        "available": available,
        "provider": provider,
        "isCloud": is_cloud,
        "requiresRefAudio": requires_ref_audio,
        "supportsVoiceInstruction": supports_voice_instruction,
        "voiceLanguage": voice_lang,
    }


def _probe_vision_capabilities(
    api_config: Any,
    *,
    llm_available: bool,
    native_llm_vision: bool,
) -> dict[str, Any]:
    raw_provider = str(getattr(api_config, "vision_provider", "auto") or "auto").strip() or "auto"
    fallback_available = False
    try:
        from ai.vision.service import configured_vision_available

        fallback_available = bool(configured_vision_available(api_config))
    except Exception:
        fallback_available = False

    if raw_provider.lower() == "auto" and llm_available and native_llm_vision:
        resolved_mode = "native"
        available = True
    elif fallback_available:
        resolved_mode = "fallback"
        available = True
    else:
        resolved_mode = "unavailable"
        available = False

    return {
        "available": available,
        "provider": raw_provider,
        "resolvedMode": resolved_mode,
        "nativeLlmVision": native_llm_vision,
        "streamingAvailable": available,
        "streamingFormats": [
            "image/jpeg",
            "image/png",
            "image/webp",
            "multipart/x-mixed-replace",
        ],
    }


def _probe_asr_capabilities(system_config: Any = None) -> dict[str, Any]:
    default_provider = "sensevoice"
    providers: list[str] = []
    try:
        from ai.asr.offline.registry import (
            DEFAULT_OFFLINE_ASR_PROVIDER,
            configure_builtin_offline_asr_adapters,
            list_offline_asr_adapters,
        )

        default_provider = DEFAULT_OFFLINE_ASR_PROVIDER
        configure_builtin_offline_asr_adapters()
        providers = sorted({entry.key for entry in list_offline_asr_adapters()})
    except Exception:
        providers = []

    streaming_providers: list[str] = []
    streaming_provider = "sherpa_onnx"
    try:
        from ai.asr.asr_adapter import normalize_asr_provider_storage_key
        from ai.asr.registry import configure_builtin_asr_adapters, list_asr_adapters

        configure_builtin_asr_adapters()
        streaming_providers = sorted({entry.key for entry in list_asr_adapters()})
        raw_stream_prov = str(getattr(system_config, "asr_provider", "") or "sherpa_onnx")
        streaming_provider = normalize_asr_provider_storage_key(raw_stream_prov)
    except Exception:
        streaming_providers = []

    return {
        "available": bool(providers),
        "defaultProvider": default_provider,
        "providers": providers,
        "streamingAvailable": bool(streaming_providers or providers),
        "streamingProvider": streaming_provider,
        "streamingProviders": streaming_providers,
        "streamingSampleRate": 16000,
        "streamingEncoding": "pcm_s16le",
    }


def _probe_t2i_capabilities(config: Any, api_config: Any) -> dict[str, Any]:
    provider = str(getattr(api_config, "t2i_provider", "") or "").strip()
    if provider.casefold() == "none":
        provider = ""
    if not provider:
        return {"available": False, "provider": "", "isCloud": False}

    is_cloud = is_cloud_t2i_provider(provider)
    available = True
    if is_cloud:
        merger = getattr(config, "merged_t2i_factory_kwargs", None)
        factory_kwargs = merger(provider, {}) if callable(merger) else {}
        available = bool(str(factory_kwargs.get("api_key") or "").strip())

    return {
        "available": available,
        "provider": provider,
        "isCloud": is_cloud,
    }


def inspect_ai_capabilities(config: Any) -> dict[str, Any]:
    """Return secret-free metadata describing available host AI backends."""
    try:
        configure_builtin_runtime_adapters()
    except Exception:
        pass

    api_config = _api_config_of(config)
    system_config = _system_config_of(config)

    llm_info, native_vision = _probe_llm_capabilities(config)
    tts_info = _probe_tts_capabilities(config, api_config, system_config)
    vision_info = _probe_vision_capabilities(
        api_config,
        llm_available=bool(llm_info["available"]),
        native_llm_vision=native_vision,
    )
    asr_info = _probe_asr_capabilities(system_config)
    t2i_info = _probe_t2i_capabilities(config, api_config)

    return {
        "version": 1,
        "llm": llm_info,
        "tts": tts_info,
        "vision": vision_info,
        "asr": asr_info,
        "t2i": t2i_info,
    }


__all__ = ["inspect_ai_capabilities"]
