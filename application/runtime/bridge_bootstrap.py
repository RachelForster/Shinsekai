"""Application-layer bridge composition, runtime check state, and plugin wiring."""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any


def activate_bridge_process_registry(project_root: str | Path) -> None:
    """Register the bridge host process ledger under ``StorageLayout.runtime_dir``."""
    from core.storage.layout import StorageLayout
    from sdk.host.process_guard import get_process_registry

    get_process_registry().activate_host(
        StorageLayout.from_env(project_root).runtime_dir
        / f"managed_processes_{os.getpid()}.jsonl"
    )


def create_bridge_state(
    project_root: str | Path,
    *,
    frontend_dist: str,
    app_root: str,
    auth_token: str,
):
    """Build unified stores, config/asset managers, and ``BridgeState``."""
    from ai.llm.formats import configure_builtin_dialog_formats
    from ai.llm.template_generator import TemplateGenerator
    from application.runtime.services import ApplicationServices
    from application.runtime.state import BridgeState
    from application.runtime.stores import build_app_stores
    from config.background_manager import BackgroundManager
    from config.character_manager import CharacterManager
    from config.config_manager import ConfigManager
    from core.media.avatar.registry import configure_builtin_formats
    from i18n import init_i18n

    from sdk.desktop_only import is_mobile

    stores = build_app_stores(project_root)
    if is_mobile():
        from config.tts_cloud_defaults import is_mobile_allowed_tts_provider

        current_api = stores.api_settings.get()
        if not stores.api_settings.path.is_file() or not is_mobile_allowed_tts_provider(
            current_api.tts_provider
        ):
            stores.api_settings.update(
                lambda current: (
                    current
                    if is_mobile_allowed_tts_provider(current.tts_provider)
                    else current.model_copy(update={"tts_provider": "none"})
                )
            )
    config_manager = ConfigManager()
    init_i18n(config_manager.config.system_config.ui_language)
    configure_builtin_formats()
    configure_builtin_dialog_formats()
    return BridgeState(
        config_manager=config_manager,
        character_manager=CharacterManager(),
        background_manager=BackgroundManager(),
        template_generator=TemplateGenerator(),
        stores=stores,
        services=ApplicationServices(stores=stores),
        frontend_dist_dir=frontend_dist,
        app_root_dir=app_root,
        project_root_dir=str(project_root),
        auth_token=auth_token,
    )


def verify_bridge_application_state(project_root: str | Path) -> None:
    """Verify stores, configuration, i18n, managers, and template generator initialize cleanly."""
    from ai.llm.template_generator import TemplateGenerator
    from application.runtime.state import BridgeState  # noqa: F401
    from application.runtime.stores import build_app_stores
    from config.background_manager import BackgroundManager
    from config.character_manager import CharacterManager
    from config.config_manager import ConfigManager
    from i18n import init_i18n

    stores = build_app_stores(project_root)
    try:
        config_manager = ConfigManager()
        init_i18n(config_manager.config.system_config.ui_language)
        CharacterManager()
        BackgroundManager()
        TemplateGenerator()
    finally:
        stores.close()


def configure_bridge_builtin_adapters() -> None:
    """Register all built-in AI providers and avatar/dialog formats cleanly."""
    from application.runtime.provider_bindings import configure_builtin_runtime_adapters

    configure_builtin_runtime_adapters()


def load_bridge_plugins(
    config_manager: Any,
    *,
    get_hf_token: Callable[[], Any],
    get_configured_models: Callable[[], Any],
    on_user_input: Callable[[dict[str, Any]], None],
    on_perception: Callable[[dict[str, Any]], Any],
    on_ui_event: Callable[[dict[str, Any]], None],
) -> None:
    """Configure builtin adapters/formats, load plugins, and bind bridge host runtimes."""
    from application.runtime.provider_bindings import load_host_plugins
    from sdk.desktop_only import is_mobile

    load_host_plugins(
        config_manager,
        get_hf_token=get_hf_token,
        get_configured_models=get_configured_models,
    )

    if is_mobile():
        return
    try:
        from plugin_system.host import (
            bind_frontend_ui_runtime,
            bind_frontend_user_input_runtime,
            bind_perception_runtime,
        )
    except ModuleNotFoundError:
        return

    bind_frontend_user_input_runtime(on_user_input)
    bind_perception_runtime(on_perception)
    bind_frontend_ui_runtime(on_ui_event)


def unbind_bridge_plugins() -> None:
    """Clear plugin host runtime callbacks during bridge shutdown."""
    from sdk.desktop_only import is_mobile

    if is_mobile():
        return
    try:
        from plugin_system.host import (
            bind_frontend_ui_runtime,
            bind_frontend_user_input_runtime,
            bind_model_assets_runtime,
            bind_perception_runtime,
        )
    except ModuleNotFoundError:
        return

    bind_frontend_ui_runtime(None)
    bind_frontend_user_input_runtime(None)
    bind_model_assets_runtime(None)
    bind_perception_runtime(None)


def close_bridge_session_stores() -> None:
    """Close any SQLite chat session stores owned by the bridge process."""
    from core.chat_history.sqlite_session_store import close_all_session_stores

    close_all_session_stores()
