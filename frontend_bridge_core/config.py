from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

from application.model_providers.catalog import (
    adapter_catalog as _adapter_catalog,
    configured_vision_available as _configured_vision_available,
    normalize_t2i_provider as _normalize_t2i_provider,
)
from application.runtime.state import BridgeState, _jsonify
from config.llm_defaults import llm_provider_requires_api_key, resolve_llm_base_url
from config.perception import default_perception_python_path
from config.t2i_defaults import (
    is_cloud_t2i_provider,
    resolve_cloud_t2i_api_key,
    resolve_cloud_t2i_base_url,
)
from config.tts_cloud_defaults import (
    cloud_tts_requires_api_key,
    is_managed_cloud_tts_provider,
    is_mobile_allowed_tts_provider,
    resolve_cloud_tts_api_key,
    resolve_cloud_tts_base_url,
)
from config.tts_provider_config import (
    installed_tts_bundle_paths,
    is_http_url,
    normalize_tts_provider,
    normalize_tts_provider_map,
    requires_tts_work_path,
    resolve_tts_server_url_for_config,
    resolve_tts_work_path_for_config,
    supports_tts_work_path,
    uses_shared_tts_server_config,
)
from config.vision_defaults import (
    resolve_vision_api_key,
    resolve_vision_base_url,
    resolve_vision_model,
    vision_llm_provider,
    vision_provider_requires_api_key,
)
from .i18n_helpers import bridge_error
from sdk.desktop_only import is_mobile
from sdk.exception.types import AppError
from .llm_discovery import (  # noqa: F401
    LlmModelDiscoveryConnectionError,
    LlmModelDiscoveryHttpError,
    _IMAGE_ONLY_MODEL_MARKERS,
    _MODEL_REQUEST_USER_AGENT,
    _anthropic_messages_endpoint,
    _base_url_host_matches,
    _fetch_llm_models,
    _iter_llm_model_items,
    _llm_chat_request_headers,
    _llm_model_id_is_image_only,
    _llm_model_item_supports_chat,
    _llm_model_option_from_item,
    _llm_model_provider_kind,
    _llm_model_request_headers,
    _llm_models_endpoint,
    _modalities_to_tags,
    _openai_chat_endpoint,
    _openai_models_endpoint,
    _request_json,
    _test_llm_connection,
    _validated_llm_endpoint,
)


def _state_project_root(state: BridgeState) -> Path:
    """Resolve the writable project/data root without falling back to the app install root."""
    candidates = (
        getattr(state, "project_root_dir", ""),
        os.environ.get("SHINSEKAI_PROJECT_ROOT", ""),
        os.environ.get("EASYAI_PROJECT_ROOT", ""),
    )
    for candidate in candidates:
        raw = str(candidate or "").strip()
        if not raw:
            continue
        try:
            return Path(raw).expanduser().resolve(strict=False)
        except (OSError, RuntimeError, ValueError):
            continue
    try:
        return Path.cwd().resolve(strict=False)
    except (OSError, RuntimeError, ValueError):
        return Path(".")


def _app_config_response(
    state: BridgeState, *, settings_only: bool = False
) -> dict[str, Any]:
    config = state.config_manager.config
    payload = _jsonify(
        {key: getattr(config, key) for key in ("api_config", "system_config")}
        if settings_only
        else config
    )
    if not isinstance(payload, dict):
        return {}
    project_root = _state_project_root(state)
    try:
        from config.mirror_env import system_config_payload_with_resolved_mirrors

        payload["system_config"] = system_config_payload_with_resolved_mirrors(state.config_manager.config.system_config)
    except Exception:
        pass
    api_config = payload.get("api_config")
    tts_bundle_paths = installed_tts_bundle_paths(project_root)
    if isinstance(api_config, dict):
        provider = str(api_config.get("llm_provider") or "Deepseek").strip() or "Deepseek"
        base_urls = api_config.get("llm_base_urls")
        if not isinstance(base_urls, dict):
            base_urls = {}
            api_config["llm_base_urls"] = base_urls
        active_base_url = str(base_urls.get(provider) or api_config.get("llm_base_url") or "").strip()
        if not active_base_url:
            try:
                from config.llm_defaults import LLM_BASE_URLS

                active_base_url = str(LLM_BASE_URLS.get(provider) or "")
            except Exception:
                pass
        api_config["llm_base_url"] = active_base_url
        if active_base_url:
            base_urls[provider] = active_base_url
        llm_model = api_config.get("llm_model")
        if not isinstance(llm_model, dict):
            llm_model = {}
            api_config["llm_model"] = llm_model
        tts_provider = normalize_tts_provider(str(api_config.get("tts_provider") or ""))
        if is_mobile() and not is_mobile_allowed_tts_provider(tts_provider):
            tts_provider = "none"
        api_config["tts_provider"] = tts_provider
        url_map = normalize_tts_provider_map(api_config.get("tts_server_urls"), kaggle_allowed=True)
        path_map = normalize_tts_provider_map(api_config.get("tts_work_paths"), kaggle_allowed=False)
        resolved_url = resolve_tts_server_url_for_config(
            {
                "gpt_sovits_url": api_config.get("gpt_sovits_url", ""),
                "tts_provider": tts_provider,
                "tts_server_urls": url_map,
            }
        )
        resolved_path = resolve_tts_work_path_for_config(
            {
                "gpt_sovits_api_path": api_config.get("gpt_sovits_api_path", ""),
                "tts_provider": tts_provider,
                "tts_work_paths": path_map,
            },
            project_root=project_root,
        )
        if uses_shared_tts_server_config(tts_provider):
            if resolved_url:
                url_map[tts_provider] = resolved_url
            if supports_tts_work_path(tts_provider) and resolved_path:
                path_map[tts_provider] = resolved_path
        api_config["tts_server_urls"] = url_map
        api_config["tts_work_paths"] = path_map
        api_config["gpt_sovits_url"] = resolved_url
        api_config["gpt_sovits_api_path"] = resolved_path
        api_config["perception_python_path"] = default_perception_python_path(
            str(api_config.get("perception_python_path") or ""),
            project_root=project_root,
            app_root=getattr(state, "app_root_dir", ""),
        )
    if settings_only:
        return payload
    if tts_bundle_paths:
        payload["tts_bundle_installed_paths"] = tts_bundle_paths
    payload["adapter_catalog"] = _adapter_catalog()
    payload["vision_available"] = _configured_vision_available(
        state.config_manager.config.api_config
    )
    return payload


def _contains_quotes(value: str) -> bool:
    return '"' in value or "'" in value


def _provider_map_value(mapping: dict[str, str], provider: str) -> str:
    return str((mapping or {}).get(provider, "") or "").strip()


def _validate_llm_config(config: Any, state: BridgeState | None) -> None:
    provider = str(config.llm_provider or "").strip()
    base_url = resolve_llm_base_url(config, provider)
    api_key = _provider_map_value(config.llm_api_key, provider)
    model = _provider_map_value(config.llm_model, provider)
    if (
        not provider
        or not base_url
        or (llm_provider_requires_api_key(provider) and not api_key)
        or not model
    ):
        raise bridge_error(ValueError, state, "llm_fields_required")
    if _contains_quotes(base_url):
        raise bridge_error(ValueError, state, "llm_base_url_quotes")


def _validate_vision_config(config: Any, state: BridgeState | None) -> None:
    vision_provider = str(getattr(config, "vision_provider", "auto") or "auto").strip().lower()
    if vision_provider in {"auto", "moondream"} or not vision_llm_provider(vision_provider):
        return
    vision_api_key = resolve_vision_api_key(config, vision_provider)
    vision_base_url = resolve_vision_base_url(config, vision_provider)
    vision_model = resolve_vision_model(config, vision_provider)
    if (
        (vision_provider_requires_api_key(vision_provider) and not vision_api_key)
        or not vision_base_url
        or not vision_model
    ):
        raise bridge_error(ValueError, state, "vision_fields_required")
    if _contains_quotes(vision_base_url) or not is_http_url(vision_base_url):
        raise bridge_error(ValueError, state, "vision_base_url_invalid")


def _validate_t2i_config(config: Any, _state: BridgeState | None) -> None:
    t2i_provider = _normalize_t2i_provider(getattr(config, "t2i_provider", ""))
    if not is_cloud_t2i_provider(t2i_provider):
        return
    t2i_api_key = resolve_cloud_t2i_api_key(config, t2i_provider)
    t2i_base_url = resolve_cloud_t2i_base_url(config, t2i_provider)
    if not t2i_api_key:
        raise AppError(
            "t2i_cloud_api_key_required",
            fallback_message=(
                "Cloud image generation requires an API key "
                "(or a matching configured LLM API key)."
            ),
            http_status=400,
        )
    if t2i_base_url and (_contains_quotes(t2i_base_url) or not is_http_url(t2i_base_url)):
        raise AppError(
            "t2i_cloud_base_url_invalid",
            fallback_message=(
                "Cloud image generation base URL must be a valid http(s) URL without quotes."
            ),
            http_status=400,
        )


def _validate_tts_config(config: Any, state: BridgeState | None) -> None:
    tts_provider = normalize_tts_provider(config.tts_provider)
    if is_mobile() and not is_mobile_allowed_tts_provider(tts_provider):
        raise AppError(
            "tts_mobile_provider_unavailable",
            fallback_message=(
                "This TTS provider is not supported on mobile. "
                "Choose a supported Cloud API provider or Disabled."
            ),
            http_status=400,
        )
    if is_managed_cloud_tts_provider(tts_provider):
        tts_api_key = resolve_cloud_tts_api_key(config, tts_provider)
        tts_base_url = resolve_cloud_tts_base_url(config, tts_provider)
        if cloud_tts_requires_api_key(config, tts_provider, base_url=tts_base_url) and not tts_api_key:
            raise AppError(
                "tts_cloud_api_key_required",
                fallback_message=(
                    "Cloud voice synthesis requires an API key "
                    "(or a matching configured LLM API key)."
                ),
                http_status=400,
            )
        if tts_base_url and (_contains_quotes(tts_base_url) or not is_http_url(tts_base_url)):
            raise AppError(
                "tts_cloud_base_url_invalid",
                fallback_message=(
                    "Cloud voice synthesis base URL must be a valid http(s) URL without quotes."
                ),
                http_status=400,
            )
        return

    if not uses_shared_tts_server_config(tts_provider):
        return

    tts_url = str(config.gpt_sovits_url or "").strip()
    tts_path = str(config.gpt_sovits_api_path or "").strip()
    if not tts_url:
        raise bridge_error(ValueError, state, "tts_url_required")
    if _contains_quotes(tts_url) or _contains_quotes(tts_path):
        raise bridge_error(ValueError, state, "tts_quotes_invalid")
    if not is_http_url(tts_url):
        raise bridge_error(ValueError, state, "tts_url_invalid")
    if requires_tts_work_path(tts_provider) and not tts_path:
        raise bridge_error(ValueError, state, "tts_work_path_required")
    if tts_path and supports_tts_work_path(tts_provider) and not Path(tts_path).expanduser().is_dir():
        raise bridge_error(ValueError, state, "tts_work_path_not_dir")


_API_CONFIG_VALIDATORS = (
    _validate_llm_config,
    _validate_vision_config,
    _validate_t2i_config,
    _validate_tts_config,
)


def _validate_api_config_for_save(config: Any, state: BridgeState | None = None) -> None:
    for validator in _API_CONFIG_VALIDATORS:
        validator(config, state)


def _save_api_config(state: BridgeState, payload: dict[str, Any]) -> Any:
    from application.perception.server_launcher import switch_running_perception_model
    from config.schema import ApiConfig

    config = ApiConfig.model_validate(payload).model_copy(deep=True)
    active_base_url = str(config.llm_base_url or "").strip() or resolve_llm_base_url(
        config, config.llm_provider
    )
    config.llm_base_url = active_base_url
    config.llm_base_urls = dict(config.llm_base_urls or {})
    config.llm_base_urls[config.llm_provider] = active_base_url
    config.tts_provider = normalize_tts_provider(config.tts_provider)
    config.t2i_provider = _normalize_t2i_provider(config.t2i_provider)
    previous = state.config_manager.config.api_config
    project_root = _state_project_root(state)

    url_map = normalize_tts_provider_map(getattr(previous, "tts_server_urls", None), kaggle_allowed=True)
    path_map = normalize_tts_provider_map(getattr(previous, "tts_work_paths", None), kaggle_allowed=False)
    prev_tts = normalize_tts_provider(str(getattr(previous, "tts_provider", "") or ""))
    if uses_shared_tts_server_config(prev_tts):
        prev_url = str(getattr(previous, "gpt_sovits_url", "") or "").strip()
        if prev_url and prev_tts not in url_map:
            url_map[prev_tts] = prev_url
        prev_path = str(getattr(previous, "gpt_sovits_api_path", "") or "").strip()
        if prev_path and supports_tts_work_path(prev_tts) and prev_tts not in path_map:
            path_map[prev_tts] = prev_path

    incoming_urls = normalize_tts_provider_map(
        payload.get("tts_server_urls") if "tts_server_urls" in payload else config.tts_server_urls,
        kaggle_allowed=True,
    )
    incoming_paths = normalize_tts_provider_map(
        payload.get("tts_work_paths") if "tts_work_paths" in payload else config.tts_work_paths,
        kaggle_allowed=False,
    )
    url_map.update(incoming_urls)
    path_map.update(incoming_paths)

    if uses_shared_tts_server_config(config.tts_provider):
        incoming_url = str(config.gpt_sovits_url or "").strip()
        if incoming_url:
            url_map[config.tts_provider] = incoming_url
        config.gpt_sovits_url = resolve_tts_server_url_for_config(
            {
                "gpt_sovits_url": incoming_url,
                "tts_provider": config.tts_provider,
                "tts_server_urls": url_map,
            }
        )
        if config.gpt_sovits_url:
            url_map[config.tts_provider] = config.gpt_sovits_url

        if not supports_tts_work_path(config.tts_provider):
            config.gpt_sovits_api_path = ""
        else:
            incoming_path = str(config.gpt_sovits_api_path or "").strip()
            if incoming_path:
                path_map[config.tts_provider] = incoming_path
            elif "tts_work_paths" in payload and config.tts_provider not in incoming_paths:
                path_map.pop(config.tts_provider, None)
            config.gpt_sovits_api_path = resolve_tts_work_path_for_config(
                {
                    "gpt_sovits_api_path": incoming_path,
                    "tts_provider": config.tts_provider,
                    "tts_work_paths": path_map,
                },
                project_root=project_root,
            )
            if config.gpt_sovits_api_path:
                path_map[config.tts_provider] = config.gpt_sovits_api_path
    else:
        config.gpt_sovits_url = ""
        config.gpt_sovits_api_path = ""

    config.tts_server_urls = url_map
    config.tts_work_paths = path_map
    config.perception_python_path = default_perception_python_path(
        config.perception_python_path,
        project_root=project_root,
        app_root=getattr(state, "app_root_dir", ""),
    )
    _validate_api_config_for_save(config, state)
    switch_running_perception_model(previous, config)
    state.config_manager.config.api_config = config
    try:
        state.config_manager.save_api_config()
    except Exception:
        state.config_manager.config.api_config = previous
        try:
            switch_running_perception_model(config, previous)
        except Exception:
            logging.getLogger(__name__).exception("Could not restore the running perception model")
        raise
    try:
        from frontend_bridge_core.routes.perception_routes import _forward_perception_command

        _forward_perception_command(
            state,
            "perception-config-sync",
            {
                "perception_enabled": config.perception_enabled,
                "perception_base_url": str(config.perception_base_url or ""),
                "perception_api_key": str(config.perception_api_key or ""),
                "perception_model": str(config.perception_model or ""),
                "perception_use_gguf": config.perception_use_gguf,
                "perception_interval_sec": float(config.perception_interval_sec),
                "perception_capture_interval_sec": float(config.perception_capture_interval_sec),
                "perception_ocr_interval_sec": float(config.perception_ocr_interval_sec),
                "perception_frame_max_side": int(config.perception_frame_max_side),
                "perception_diff_threshold": float(config.perception_diff_threshold),
                "perception_ocr_enabled": config.perception_ocr_enabled,
                "perception_reflex_enabled": bool(config.perception_reflex_enabled),
                "perception_reflex_cooldown_sec": float(config.perception_reflex_cooldown_sec),
                "perception_proactive_enabled": bool(config.perception_proactive_enabled),
                "perception_salience_threshold": float(config.perception_salience_threshold),
                "perception_proactive_cooldown_sec": float(config.perception_proactive_cooldown_sec),
            },
        )
    except Exception:
        pass
    return config
