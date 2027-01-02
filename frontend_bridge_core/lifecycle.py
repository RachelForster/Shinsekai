"""Bridge transport state, signal wiring, and plugin callback adapters."""

from __future__ import annotations

import contextlib
import os
import secrets
import signal
import threading
from collections.abc import Callable
from typing import Any

from application.runtime.bridge_lifecycle import (
    shutdown_bridge_application,
    start_bridge_plugin_loader,
)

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


def _stop_bridge_transport(state: Any) -> None:
    chat_stream = getattr(state, "chat_stream", None)
    if chat_stream is not None:
        chat_stream.stop()


def shutdown_bridge_runtime(reason: str) -> None:
    """Delegate application/session/runtime teardown while stopping bridge transports."""
    shutdown_bridge_application(
        reason,
        get_state=get_bridge_state,
        stop_transport=_stop_bridge_transport,
        on_log=restart_debug_log,
    )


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


def start_plugin_loader(state: Any, logger: Any) -> threading.Thread:
    """Start application plugin loading with bridge-specific transport callbacks."""
    from frontend_bridge_core.model_assets import (
        configured_model_values,
        huggingface_token,
    )
    from frontend_bridge_core.routes.perception_routes import (
        forward_plugin_perception_from_bridge,
    )

    return start_bridge_plugin_loader(
        state,
        logger=logger,
        get_hf_token=lambda: huggingface_token(state),
        get_configured_models=lambda: configured_model_values(state),
        on_user_input=lambda event: forward_plugin_user_input(state, event),
        on_perception=lambda payload: forward_plugin_perception_from_bridge(
            state, payload
        ),
        on_ui_event=lambda event: _emit_plugin_ui_event(state, event),
        on_log=restart_debug_log,
    )
