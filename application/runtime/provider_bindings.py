"""Shared composition helpers for built-in runtime adapters and plugin host bindings."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any


def configure_builtin_runtime_adapters() -> None:
    """Register all built-in AI providers and avatar/dialog formats cleanly."""
    from ai.asr.registry import configure_builtin_asr_adapters
    from ai.llm.formats import configure_builtin_dialog_formats
    from ai.llm.registry import configure_builtin_llm_adapters
    from ai.t2i.registry import configure_builtin_t2i_adapters
    from ai.tts.registry import configure_builtin_tts_adapters
    from core.media.avatar.registry import configure_builtin_formats

    configure_builtin_llm_adapters()
    configure_builtin_tts_adapters()
    configure_builtin_asr_adapters()
    configure_builtin_t2i_adapters()
    configure_builtin_formats()
    configure_builtin_dialog_formats()


def register_mcp_tools_adapter(tool_manager: Any) -> None:
    """Register configured MCP tools on the provided ``ToolManager``."""
    from ai.tools.mcp_tool_setup import register_mcp_tools_from_config

    register_mcp_tools_from_config(tool_manager)


def extract_model_asset_settings(
    config: Any,
) -> tuple[Callable[[], str], Callable[[], dict[str, str]]]:
    """Build lazy Hugging Face token and configured asset lookup callbacks."""
    from application.model_assets.registry import (
        ASR_FASTER_WHISPER_ASSET_ID,
        PERCEPTION_VLM_ASSET_ID,
    )
    from config.providers.perception import DEFAULT_PERCEPTION_MODEL

    def get_token() -> str:
        return str(
            getattr(
                getattr(getattr(config, "config", None), "api_config", None),
                "hugging_face_access_token",
                "",
            )
            or ""
        ).strip()

    def get_configured_values() -> dict[str, str]:
        api_config = getattr(getattr(config, "config", None), "api_config", None)
        return {
            ASR_FASTER_WHISPER_ASSET_ID: str(
                getattr(
                    getattr(
                        getattr(config, "config", None),
                        "system_config",
                        None,
                    ),
                    "asr_whisper_model_size",
                    "",
                )
                or "small"
            ).strip()
            or "small",
            PERCEPTION_VLM_ASSET_ID: str(
                api_config
                and getattr(
                    api_config,
                    "perception_model",
                    DEFAULT_PERCEPTION_MODEL,
                )
                or DEFAULT_PERCEPTION_MODEL
            ).strip()
            or DEFAULT_PERCEPTION_MODEL,
        }

    return get_token, get_configured_values


def build_plugin_runtime_bindings(
    *,
    plugin_bindings_cls: Any = None,
    extra_bindings: Mapping[str, Any] | None = None,
) -> Any:
    """Assemble ``PluginRuntimeBindings`` from the shared host registries."""
    from ai.asr.registry import configure_registered_asr_adapters
    from ai.llm.formats import configure_registered_dialog_formats
    from ai.llm.registry import configure_registered_llm_adapters
    from ai.t2i.registry import configure_registered_t2i_adapters
    from ai.tools.tool_manager import ToolManager
    from ai.tts.registry import configure_registered_tts_adapters
    from ai.vision.fallback_registry import configure_registered_fallbacks
    from application.model_assets.download_model import configure_registered_model_assets
    from core.media.avatar.registry import configure_registered_formats

    bindings_cls = plugin_bindings_cls
    if bindings_cls is None:
        from plugin_system.host import PluginRuntimeBindings

        bindings_cls = PluginRuntimeBindings

    kwargs: dict[str, Any] = {
        "configure_llm_adapters": configure_registered_llm_adapters,
        "configure_tts_adapters": configure_registered_tts_adapters,
        "configure_asr_adapters": configure_registered_asr_adapters,
        "configure_t2i_adapters": configure_registered_t2i_adapters,
        "create_tool_manager": ToolManager,
        "configure_vision_fallbacks": configure_registered_fallbacks,
        "configure_avatar_formats": configure_registered_formats,
        "configure_dialog_formats": configure_registered_dialog_formats,
        "register_mcp_tools": register_mcp_tools_adapter,
        "configure_model_assets": configure_registered_model_assets,
    }
    if extra_bindings:
        kwargs.update(extra_bindings)
    return bindings_cls(**kwargs)


def load_host_plugins(
    config: Any,
    *,
    get_hf_token: Callable[[], Any] | None = None,
    get_configured_models: Callable[[], Any] | None = None,
    extra_bindings: Mapping[str, Any] | None = None,
) -> Any | None:
    """Register built-ins, bind model asset dispatch, and load host plugins."""
    from application.model_assets.download_model import (
        create_plugin_model_assets_dispatcher,
    )
    from sdk.desktop_only import is_mobile

    configure_builtin_runtime_adapters()

    if is_mobile():
        return None
    try:
        from plugin_system.host import (
            PluginRuntimeBindings,
            bind_model_assets_runtime,
            ensure_plugins_loaded,
        )
    except ModuleNotFoundError:
        return None

    default_token_fn, default_models_fn = extract_model_asset_settings(config)
    bind_model_assets_runtime(
        create_plugin_model_assets_dispatcher(
            get_token=get_hf_token if get_hf_token is not None else default_token_fn,
            get_configured_values=(
                get_configured_models
                if get_configured_models is not None
                else default_models_fn
            ),
        )
    )
    return ensure_plugins_loaded(
        config,
        runtime_bindings=build_plugin_runtime_bindings(
            plugin_bindings_cls=PluginRuntimeBindings,
            extra_bindings=extra_bindings,
        ),
    )


__all__ = [
    "build_plugin_runtime_bindings",
    "configure_builtin_runtime_adapters",
    "extract_model_asset_settings",
    "load_host_plugins",
    "register_mcp_tools_adapter",
]
