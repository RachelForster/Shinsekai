"""Safe optional bindings between chat runtime and ``plugin_system.host``."""

from __future__ import annotations

from typing import Any

from sdk.desktop_only import is_mobile


def try_import_plugin_host() -> tuple[Any, Any, Any] | None:
    """Return ``(bind_model_assets_runtime, ensure_plugins_loaded, PluginRuntimeBindings)`` if available."""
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
    return (bind_model_assets_runtime, ensure_plugins_loaded, PluginRuntimeBindings)


def try_bind_frontend_ui_runtime(callback: Any | None) -> None:
    """Bind or clear plugin frontend UI event emission when plugins are supported."""
    if is_mobile():
        return
    try:
        from plugin_system.host import bind_frontend_ui_runtime
    except ModuleNotFoundError:
        return
    bind_frontend_ui_runtime(callback)


def try_unbind_plugin_runtimes() -> None:
    """Clear plugin UI and model asset callbacks during chat shutdown."""
    if is_mobile():
        return
    try:
        from plugin_system.host import (
            bind_frontend_ui_runtime,
            bind_model_assets_runtime,
        )
    except ModuleNotFoundError:
        return
    bind_frontend_ui_runtime(None)
    bind_model_assets_runtime(None)
