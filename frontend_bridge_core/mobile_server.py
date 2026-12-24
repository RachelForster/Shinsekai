"""Loopback HTTP/WebSocket bridge host for embedded mobile Python runtimes."""

from __future__ import annotations

import contextlib
from dataclasses import dataclass
import os
from pathlib import Path
import secrets
import threading
from typing import Any

from application.chat.composition import configure_chat_launcher, reset_chat_launcher
from application.runtime.bridge_bootstrap import configure_bridge_builtin_adapters
from application.runtime.bridge_lifecycle import (
    prepare_bridge_application,
    start_bridge_runtime_services,
)
from application.runtime.state import set_plugin_load_status
from frontend_bridge_core.chat_stream import ChatStreamService
from frontend_bridge_core.http_server import BridgeThreadingHTTPServer
from frontend_bridge_core.lifecycle import set_bridge_state, shutdown_bridge_runtime
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.runtime_context import (
    configure_runtime_context,
    restart_debug_log,
)
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from frontend_bridge_core.transport.in_process_chat import (
    spawn_in_process_chat,
    stop_in_process_chat,
)
from sdk.logging import configure_logging, get_logger, shutdown_logging


@dataclass
class _EmbeddedBridge:
    host: str
    port: int
    token: str
    url: str
    server: BridgeThreadingHTTPServer
    thread: threading.Thread
    state: Any

    def info(self) -> dict[str, Any]:
        return {
            "host": self.host,
            "port": self.port,
            "token": self.token,
            "url": self.url,
        }


_bridge_lock = threading.RLock()
_active_bridge: _EmbeddedBridge | None = None


def _start_agent_services_async(
    state: Any,
    *,
    host: str,
    port: int,
    token: str,
    logger: Any,
) -> None:
    def _runner() -> None:
        try:
            start_bridge_runtime_services(
                state,
                agent_tools=build_bridge_http_tools(host, port, token),
            )
        except Exception:
            logger.exception(
                "Mobile embedded agent runtime startup failed",
                extra={"event": "mobile.bridge.agent_start_failed"},
            )

    threading.Thread(
        target=_runner,
        name="shinsekai-mobile-services",
        daemon=True,
    ).start()


def start_embedded_bridge(
    project_root: str | None = None,
    *,
    host: str = "127.0.0.1",
    port: int = 0,
    auth_token: str | None = None,
    start_agent: bool = False,
) -> dict[str, Any]:
    """Start (or reuse) the in-process loopback bridge HTTP/WebSocket server."""
    global _active_bridge

    with _bridge_lock:
        if _active_bridge is not None and _active_bridge.thread.is_alive():
            return _active_bridge.info()

        os.environ["SHINSEKAI_RUNTIME_TARGET"] = "mobile"
        if project_root:
            Path(project_root).mkdir(parents=True, exist_ok=True)
        _repo_root_value, _frontend_dist, resolved_app_root = configure_runtime_context(
            project_root=project_root,
            frontend_dist="",
            app_root=None,
        )
        resolved_project_root = os.environ["EASYAI_PROJECT_ROOT"]
        logging_configured = False
        configure_logging("frontend-bridge", project_root=Path(resolved_project_root))
        logging_configured = True
        logger = get_logger(__name__)

        bridge_auth_token = (
            str(auth_token or "").strip()
            or os.environ.get("SHINSEKAI_BRIDGE_AUTH_TOKEN", "").strip()
            or secrets.token_urlsafe(32)
        )

        server: BridgeThreadingHTTPServer | None = None
        state: Any | None = None
        try:
            configure_chat_launcher(
                spawn=spawn_in_process_chat,
                stop_child=stop_in_process_chat,
            )
            configure_bridge_builtin_adapters()
            state = prepare_bridge_application(
                resolved_project_root,
                frontend_dist="",
                app_root=resolved_app_root,
                auth_token=bridge_auth_token,
            )
            stores = getattr(state, "stores", None)
            if stores is not None:
                state.template_dir_path = str(
                    stores.layout.data_dir / "character_templates"
                )
                state.history_dir = str(stores.layout.chat_history_dir)
            set_plugin_load_status(state, "ready")
            set_bridge_state(state)

            # Bind the HTTP server before instantiating ChatStreamService so
            # resource URLs and http_base know the real ephemeral loopback port.
            server = BridgeThreadingHTTPServer((host, int(port)), FrontendBridgeHandler)
            actual_port = int(server.server_address[1])

            state.chat_stream = ChatStreamService(
                host=host,
                bridge_port=actual_port,
                auth_token=bridge_auth_token,
            )
            state.resource_urls = state.chat_stream.resource_urls
            state.chat_stream.start()
            server.state = state  # type: ignore[attr-defined]

            http_thread = threading.Thread(
                target=server.serve_forever,
                name="shinsekai-mobile-http",
                daemon=True,
            )
            http_thread.start()

            bridge = _EmbeddedBridge(
                host=host,
                port=actual_port,
                token=bridge_auth_token,
                url=f"http://{host}:{actual_port}",
                server=server,
                thread=http_thread,
                state=state,
            )
            _active_bridge = bridge
            restart_debug_log(
                f"mobile bridge listening host={host} port={actual_port} "
                f"project_root={resolved_project_root}"
            )
            logger.info(
                "Embedded mobile bridge listening",
                extra={
                    "event": "mobile.http.server.started",
                    "host": host,
                    "port": actual_port,
                },
            )
            if start_agent:
                _start_agent_services_async(
                    state,
                    host=host,
                    port=actual_port,
                    token=bridge_auth_token,
                    logger=logger,
                )
            return bridge.info()
        except BaseException:
            with contextlib.suppress(Exception):
                if server is not None:
                    server.server_close()
            if state is not None:
                with contextlib.suppress(Exception):
                    shutdown_bridge_runtime("mobile bridge start failed")
            set_bridge_state(None)
            reset_chat_launcher()
            _active_bridge = None
            if logging_configured:
                with contextlib.suppress(Exception):
                    shutdown_logging()
            raise


def get_embedded_bridge_info() -> dict[str, Any] | None:
    """Return active loopback bridge endpoint info, or None if stopped."""
    with _bridge_lock:
        if _active_bridge is None or not _active_bridge.thread.is_alive():
            return None
        return _active_bridge.info()


def stop_embedded_bridge(reason: str = "mobile shutdown") -> None:
    """Stop the embedded loopback bridge server and reset mobile launcher hooks."""
    global _active_bridge

    with _bridge_lock:
        bridge = _active_bridge
        _active_bridge = None
        if bridge is None:
            return

        with contextlib.suppress(Exception):
            bridge.server.shutdown()
        with contextlib.suppress(Exception):
            bridge.server.server_close()
        bridge.thread.join(timeout=2.0)

        with contextlib.suppress(Exception):
            shutdown_bridge_runtime(reason)
        set_bridge_state(None)
        reset_chat_launcher()
        with contextlib.suppress(Exception):
            shutdown_logging()


__all__ = [
    "get_embedded_bridge_info",
    "start_embedded_bridge",
    "stop_embedded_bridge",
]
