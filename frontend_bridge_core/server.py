"""HTTP/WebSocket bridge server startup and graceful teardown orchestration."""

from __future__ import annotations

import contextlib
import os
import secrets
from http.server import ThreadingHTTPServer
from pathlib import Path

from application.characters.import_recovery import recover_model_imports
from application.runtime.bridge_bootstrap import (
    activate_bridge_process_registry,
    create_bridge_state,
)
from application.story.generation_recovery import recover_story_generations
from config.mirror_env import apply_mirror_environment_from_system_config
from config.network_proxy import apply_network_proxy_environment_from_system_config
from frontend_bridge_core.chat_stream import ChatStreamService
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.static import _schedule_browser_open
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from frontend_bridge_core.transport.mobile_access import MobileAccessTransport
from sdk.logging import configure_logging, get_logger

from .lifecycle import (
    install_bridge_signal_handlers,
    set_bridge_state,
    shutdown_bridge_runtime,
    start_plugin_loader,
)
from .runtime_context import configure_runtime_context, restart_debug_log
from .watchdog import exit_bridge_after_parent_loss, start_parent_watchdog


def run(
    host: str,
    port: int,
    project_root: str | None = None,
    frontend_dist: str | None = "frontend/dist",
    open_browser: bool = False,
    parent_pid: int | None = None,
    app_root: str | None = None,
    auth_token: str | None = None,
) -> None:
    restart_debug_log(
        f"run start host={host} port={port} project_root={project_root or ''} "
        f"app_root={app_root or ''} frontend_dist={frontend_dist or ''} parent_pid={parent_pid or 0}"
    )
    install_bridge_signal_handlers(shutdown=shutdown_bridge_runtime)
    start_parent_watchdog(
        parent_pid,
        on_parent_loss=lambda detail: exit_bridge_after_parent_loss(
            detail, shutdown=shutdown_bridge_runtime
        ),
    )
    _repo_root_value, resolved_frontend_dist, resolved_app_root = (
        configure_runtime_context(project_root, frontend_dist, app_root)
    )
    resolved_project_root = os.environ["EASYAI_PROJECT_ROOT"]
    activate_bridge_process_registry(resolved_project_root)
    configure_logging("frontend-bridge", project_root=Path(resolved_project_root))
    logger = get_logger(__name__)

    apply_network_proxy_environment_from_system_config()
    apply_mirror_environment_from_system_config()
    os.environ["SHINSEKAI_MEMORY_SERVICE_OWNER"] = "1"
    os.environ["SHINSEKAI_KNOWLEDGE_SERVICE_OWNER"] = "1"

    bridge_auth_token = (
        str(auth_token or "").strip()
        or os.environ.get("SHINSEKAI_BRIDGE_AUTH_TOKEN", "").strip()
        or secrets.token_urlsafe(32)
    )
    state = create_bridge_state(
        resolved_project_root,
        frontend_dist=resolved_frontend_dist,
        app_root=resolved_app_root,
        auth_token=bridge_auth_token,
    )
    set_bridge_state(state)
    recover_model_imports(state)

    state.chat_stream = ChatStreamService(
        host=host, bridge_port=port, auth_token=bridge_auth_token
    )
    state.resource_urls = state.chat_stream.resource_urls
    state.chat_stream.start()

    def create_mobile_http_server(
        bind_host: str, mobile_port: int
    ) -> ThreadingHTTPServer:
        mobile_server = ThreadingHTTPServer(
            (bind_host, mobile_port),
            FrontendBridgeHandler,
        )
        mobile_server.state = state  # type: ignore[attr-defined]
        return mobile_server

    state.mobile_access_service = MobileAccessTransport(
        auth_token=bridge_auth_token,
        http_server_factory=create_mobile_http_server,
        preferred_http_port=port + 2,
        start_websocket=state.chat_stream.start_mobile_listener,
        stop_websocket=state.chat_stream.stop_mobile_listener,
    )
    server = ThreadingHTTPServer((host, port), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    restart_debug_log(
        f"server listening host={host} port={port} frontend_dist={resolved_frontend_dist}"
    )
    start_plugin_loader(state, logger)
    recover_story_generations(state)
    logger.info(
        "Frontend bridge listening",
        extra={"event": "http.server.started", "host": host, "port": port},
    )
    frontend_index = (
        Path(resolved_frontend_dist) / "index.html" if resolved_frontend_dist else None
    )
    if frontend_index and frontend_index.is_file():
        logger.info(
            "Serving built frontend",
            extra={
                "event": "frontend.static.ready",
                "frontend_dist": str(frontend_index.parent),
            },
        )
        if open_browser:
            _schedule_browser_open(
                f"http://{host}:{port}/?shinsekai_bridge_token={bridge_auth_token}#/settings/api"
            )
    elif resolved_frontend_dist:
        logger.warning(
            "Built frontend not found; API bridge only",
            extra={
                "event": "frontend.static.missing",
                "frontend_dist": resolved_frontend_dist,
            },
        )
    restart_debug_log("serve_forever enter")
    try:
        state.services.start_agent(
            state.config_manager,
            tools=build_bridge_http_tools(
                str(server.server_address[0]),
                int(server.server_address[1]),
                bridge_auth_token,
            ),
        )
        server.serve_forever()
    finally:
        restart_debug_log("serve_forever exit")
        with contextlib.suppress(Exception):
            server.server_close()
        generation_service = getattr(state, "story_generation_service", None)
        recovery = getattr(generation_service, "_recovery", None)
        if recovery is not None:
            recovery.stop()
        shutdown_bridge_runtime("server exit")
        set_bridge_state(None)
