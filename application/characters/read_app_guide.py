"""Let a character look up how Shinsekai works and how it is set up right now."""

from __future__ import annotations

from typing import Any

from ai.llm.template.session.app_guide import APP_GUIDE_SPEC, AppGuidePromptContext
from application.agent.skills import read_bundled_skill
from config.providers.llm import resolve_llm_api_credentials
from config.providers.vision import resolve_vision_model, resolve_vision_provider
from config.specs import get_asr_provider_spec, get_t2i_provider_spec, get_tts_provider_spec
from core.app_update.github_bundle import read_local_version, resolve_project_root

MANUAL = "shinsekai-guide"
_NOT_SET = "not set up"


def read_app_guide(config: Any, *, locale: str) -> str:
    return APP_GUIDE_SPEC.render_system(
        AppGuidePromptContext(locale=locale, manual=read_bundled_skill(MANUAL), setup=_current_setup(config))
    )


def _current_setup(config: Any) -> dict[str, str]:
    """What is chosen, by name only: no key, address or folder leaves the settings here."""
    api, system = config.config.api_config, config.config.system_config
    provider, model, _base_url, _api_key = resolve_llm_api_credentials(config)
    voice = get_tts_provider_spec(api.tts_provider)
    listening = get_asr_provider_spec(getattr(system, "asr_provider", ""))
    drawing = get_t2i_provider_spec(api.t2i_provider)
    seeing = resolve_vision_provider(api)
    return {
        "app_version": read_local_version(resolve_project_root()) or "unknown",
        "chat_model": " / ".join(filter(None, (provider, model))) or _NOT_SET,
        # A service from a plugin has no entry of its own; its id is what the settings page shows.
        "voice_output": (voice.catalog_label or voice.id) if voice else _chosen(api.tts_provider),
        "speech_recognition": listening.label if listening else _chosen(getattr(system, "asr_provider", "")),
        "image_recognition": " / ".join(filter(None, (seeing, resolve_vision_model(api, seeing))))
        if seeing != "auto" else _NOT_SET,
        "image_generation": drawing.catalog_label if drawing else _chosen(api.t2i_provider),
        "screen_watching": "on" if api.perception_enabled else "off",
    }


def _chosen(value: Any) -> str:
    name = str(value or "").strip()
    return "off" if name.lower() in {"", "none"} else name


__all__ = ["read_app_guide"]
