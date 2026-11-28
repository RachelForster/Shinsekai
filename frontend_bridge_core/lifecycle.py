"""Bridge runtime state ownership, signal handling, background plugin loading, and shutdown."""

from __future__ import annotations

import contextlib
import os
import secrets
import signal
import threading
import time
from collections.abc import Callable
from typing import Any

from .runtime_context import restart_debug_log

_bridge_state_lock = threading.Lock()
_bridge_state = None


def set_bridge_state(state: Any) -> None:
    global _bridge_state
    with _bridge_state_lock:
        _bridge_state = state


def get_bridge_state() -> Any:
    with _bridge_state_lock:
        return _bridge_state


def forward_plugin_user_input(state: Any, event: dict[str, Any]) -> None:
    """Forward one validated frontend-action input event to the Chat process."""
    session_id = str(getattr(state, "chat_session", {}).get("sessionId") or "").strip()
    chat_stream = getattr(state, "chat_stream", None)
    if not session_id or chat_stream is None:
        raise RuntimeError("No active React Chat runtime can accept plugin input")
    command = {
        "cmdId": secrets.token_hex(16),
        "payload": {
            "attachments": [],
            "text": str(event.get("text") or ""),
        },
        "type": "send-message",
    }
    if not chat_stream.send_command(session_id, command):
        raise RuntimeError("The active React Chat runtime rejected plugin input")


def _emit_plugin_ui_event(state: Any, event: dict[str, Any]) -> None:
    session_id = str(getattr(state, "chat_session", {}).get("sessionId") or "").strip()
    chat_stream = getattr(state, "chat_stream", None)
    if not session_id or chat_stream is None or not chat_stream.publish_event(session_id, event):
        raise RuntimeError("No active React Chat runtime can present plugin pages")


def shutdown_bridge_runtime(reason: str) -> None:
    restart_debug_log(f"bridge runtime shutdown begin reason={reason}")
    state = get_bridge_state()
    if state is not None:
        try:
            from application.runtime.tasks import shutdown_background_tasks

            shutdown_background_tasks(state, wait_timeout=5.0)
        except Exception as exc:
            restart_debug_log(
                f"bridge background task shutdown failed reason={reason} error={exc}"
            )
    services = getattr(state, "services", None)
    close_runtimes = getattr(services, "close_runtimes", None)
    if callable(close_runtimes):
        try:
            close_runtimes()
        except Exception as exc:
            restart_debug_log(
                f"bridge runtime Agent shutdown failed reason={reason} error={exc}"
            )
    elif services is not None:
        try:
            services.close()
        except Exception as exc:
            restart_debug_log(
                f"bridge runtime Agent shutdown failed reason={reason} error={exc}"
            )
    try:
        from application.runtime.bridge_bootstrap import unbind_bridge_plugins

        unbind_bridge_plugins()
    except Exception as exc:
        restart_debug_log(
            f"bridge runtime plugin transport unbind failed reason={reason} error={exc}"
        )
    try:
        from application.chat.composition import shutdown_active_chat_process

        shutdown_active_chat_process(wait_timeout=1.5)
    except Exception as exc:
        restart_debug_log(
            f"bridge runtime chat shutdown failed reason={reason} error={exc}"
        )
    try:
        from application.perception.server_launcher import (
            shutdown_perception_local_server,
        )

        shutdown_perception_local_server()
    except Exception as exc:
        restart_debug_log(
            f"bridge perception local server shutdown failed reason={reason} error={exc}"
        )
    try:
        from sdk.process_guard import get_process_registry

        get_process_registry().shutdown_host_all(timeout=3.0)
    except Exception as exc:
        restart_debug_log(
            f"bridge managed process shutdown failed reason={reason} error={exc}"
        )

    state = get_bridge_state()
    if state is not None:
        presenter = getattr(state, "reminder_presenter", None)
        if presenter is not None:
            presenter.close()
        try:
            from application.chat.composition import _session_lifecycle

            lifecycle = _session_lifecycle(state)
            try:
                lifecycle.closing(reason)
            finally:
                try:
                    lifecycle.ended(reason)
                finally:
                    lifecycle.dispose()
        except Exception as exc:
            restart_debug_log(
                f"bridge runtime session cleanup failed reason={reason} error={exc}"
            )
    chat_stream = getattr(state, "chat_stream", None) if state is not None else None
    if chat_stream is not None:
        try:
            chat_stream.stop()
        except Exception as exc:
            restart_debug_log(
                f"bridge runtime chat stream stop failed reason={reason} error={exc}"
            )
    try:
        from application.memory.manage_memories import shutdown_memory_runtime

        shutdown_memory_runtime()
    except Exception as exc:
        restart_debug_log(
            f"bridge runtime memory shutdown failed reason={reason} error={exc}"
        )
    try:
        from application.knowledge.runtime import shutdown_knowledge_runtime

        shutdown_knowledge_runtime()
    except Exception as exc:
        restart_debug_log(
            f"bridge runtime knowledge shutdown failed reason={reason} error={exc}"
        )
    try:
        from application.runtime.bridge_bootstrap import close_bridge_session_stores

        close_bridge_session_stores()
    except Exception as exc:
        restart_debug_log(
            f"bridge runtime session store shutdown failed reason={reason} error={exc}"
        )
    if services is not None and callable(close_runtimes):
        try:
            services.close()
        except Exception as exc:
            restart_debug_log(
                f"bridge runtime stores shutdown failed reason={reason} error={exc}"
            )
    restart_debug_log(f"bridge runtime shutdown completed reason={reason}")


def install_bridge_signal_handlers(
    *,
    shutdown: Callable[[str], None] = shutdown_bridge_runtime,
) -> None:
    def handle_signal(signum, _frame) -> None:
        restart_debug_log(f"bridge signal received signum={signum}")
        shutdown(f"signal {signum}")
        os._exit(0)

    for signum in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGINT", None)):
        if signum is None:
            continue
        with contextlib.suppress(ValueError):
            signal.signal(signum, handle_signal)


def start_plugin_loader(state: Any, logger: Any) -> None:
    from application.runtime.state import set_plugin_load_status

    def load_plugins() -> None:
        time.sleep(0.05)
        set_plugin_load_status(state, "loading")
        restart_debug_log("plugin load background start")
        try:
            from application.runtime.bridge_bootstrap import load_bridge_plugins
            from frontend_bridge_core.model_assets import (
                configured_model_values,
                huggingface_token,
            )
            from frontend_bridge_core.routes.perception_routes import (
                forward_plugin_perception_from_bridge,
            )

            load_bridge_plugins(
                state.config_manager,
                get_hf_token=lambda: huggingface_token(state),
                get_configured_models=lambda: configured_model_values(state),
                on_user_input=lambda event: forward_plugin_user_input(state, event),
                on_perception=lambda payload: forward_plugin_perception_from_bridge(
                    state, payload
                ),
                on_ui_event=lambda event: _emit_plugin_ui_event(state, event),
            )
        except Exception as exc:
            set_plugin_load_status(state, "error", error=str(exc))
            restart_debug_log(f"plugin load background failed error={exc}")
            logger.exception("Plugin load failed", extra={"event": "plugin.load.failed"})
            return
        set_plugin_load_status(state, "ready")
        restart_debug_log("plugin load background completed")
        logger.info("Plugin load completed", extra={"event": "plugin.load.completed"})

    thread = threading.Thread(
        target=load_plugins,
        name="shinsekai-plugin-loader",
        daemon=True,
    )
    thread.start()
