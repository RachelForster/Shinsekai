"""Application-layer bridge startup, plugin loader, and resilient shutdown lifecycle."""

from __future__ import annotations

import os
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any


def prepare_bridge_application(
    project_root: str | Path,
    *,
    frontend_dist: str,
    app_root: str,
    auth_token: str,
) -> Any:
    """Initialize bridge process registry, env policy, stores, state, and pending imports."""
    from application.characters.import_recovery import (
        recover_model_imports,
        recover_prefix_relocations,
        recover_voice_designs,
    )
    from application.runtime.bridge_bootstrap import (
        activate_bridge_process_registry,
        create_bridge_state,
    )
    from application.runtime.seed_starter_preset import seed_bridge_starter_presets
    from config.env.mirror import apply_mirror_environment_from_system_config
    from config.env.proxy import apply_network_proxy_environment_from_system_config

    activate_bridge_process_registry(project_root)
    apply_network_proxy_environment_from_system_config()
    apply_mirror_environment_from_system_config()
    os.environ["SHINSEKAI_MEMORY_SERVICE_OWNER"] = "1"
    os.environ["SHINSEKAI_KNOWLEDGE_SERVICE_OWNER"] = "1"
    state = create_bridge_state(
        project_root,
        frontend_dist=frontend_dist,
        app_root=app_root,
        auth_token=auth_token,
    )
    recover_prefix_relocations(state)
    recover_voice_designs(state)
    recover_model_imports(state)
    seed_bridge_starter_presets(state, project_root=project_root, app_dir=app_root)
    return state


def start_bridge_plugin_loader(
    state: Any,
    *,
    logger: Any,
    get_hf_token: Callable[[], Any],
    get_configured_models: Callable[[], Any],
    on_user_input: Callable[[dict[str, Any]], None],
    on_perception: Callable[[dict[str, Any]], Any],
    on_ui_event: Callable[[dict[str, Any]], None],
    on_log: Callable[[str], None] | None = None,
) -> threading.Thread:
    """Spawn background plugin loading with injected transport callbacks."""
    from application.runtime.state import mark_plugin_load_scheduled, set_plugin_load_status

    def _log(message: str) -> None:
        if on_log is not None:
            on_log(message)

    def load_plugins() -> None:
        time.sleep(0.05)
        set_plugin_load_status(state, "loading")
        _log("plugin load background start")
        try:
            from application.runtime.bridge_bootstrap import load_bridge_plugins

            load_bridge_plugins(
                state.config_manager,
                get_hf_token=get_hf_token,
                get_configured_models=get_configured_models,
                on_user_input=on_user_input,
                on_perception=on_perception,
                on_ui_event=on_ui_event,
            )
        except Exception as exc:
            set_plugin_load_status(state, "error", error=str(exc))
            _log(f"plugin load background failed error={exc}")
            logger.exception(
                "Plugin load failed",
                extra={"event": "plugin.load.failed"},
            )
            return
        set_plugin_load_status(state, "ready")
        _log("plugin load background completed")
        logger.info("Plugin load completed", extra={"event": "plugin.load.completed"})

    mark_plugin_load_scheduled(state)
    thread = threading.Thread(
        target=load_plugins,
        name="shinsekai-plugin-loader",
        daemon=True,
    )
    thread.start()
    return thread


def start_bridge_runtime_services(state: Any, *, agent_tools: Any = ()) -> None:
    """Start story recovery and the resident agent runtime for the bridge."""
    from application.story.generation_recovery import recover_story_generations

    recover_story_generations(state)
    state.services.start_agent(state.config_manager, tools=agent_tools)


def shutdown_bridge_application(
    reason: str,
    *,
    get_state: Callable[[], Any],
    stop_transport: Callable[[Any], None] | None = None,
    on_log: Callable[[str], None] | None = None,
) -> None:
    """Coordinate ordered application, task, runtime, session, and store shutdown."""

    def _log(message: str) -> None:
        if on_log is not None:
            on_log(message)

    _log(f"bridge runtime shutdown begin reason={reason}")
    state = get_state()
    if state is not None:
        generation_service = getattr(state, "story_generation_service", None)
        recovery = getattr(generation_service, "_recovery", None)
        if recovery is not None:
            try:
                recovery.stop()
            except Exception as exc:
                _log(
                    f"bridge story generation recovery shutdown failed reason={reason} error={exc}"
                )
        try:
            from application.runtime.tasks import shutdown_background_tasks

            shutdown_background_tasks(state, wait_timeout=5.0)
        except Exception as exc:
            _log(f"bridge background task shutdown failed reason={reason} error={exc}")

    services = getattr(state, "services", None)
    close_runtimes = getattr(services, "close_runtimes", None)
    if callable(close_runtimes):
        try:
            close_runtimes()
        except Exception as exc:
            _log(f"bridge runtime Agent shutdown failed reason={reason} error={exc}")
    elif services is not None:
        try:
            services.close()
        except Exception as exc:
            _log(f"bridge runtime Agent shutdown failed reason={reason} error={exc}")

    try:
        from application.runtime.bridge_bootstrap import unbind_bridge_plugins

        unbind_bridge_plugins()
    except Exception as exc:
        _log(
            f"bridge runtime plugin transport unbind failed reason={reason} error={exc}"
        )

    try:
        from application.chat.composition import shutdown_active_chat_process

        shutdown_active_chat_process(wait_timeout=1.5)
    except Exception as exc:
        _log(f"bridge runtime chat shutdown failed reason={reason} error={exc}")

    try:
        from application.perception.server_launcher import (
            shutdown_perception_local_server,
        )

        shutdown_perception_local_server()
    except Exception as exc:
        _log(f"bridge perception local server shutdown failed reason={reason} error={exc}")

    try:
        from sdk.host.process_guard import get_process_registry

        get_process_registry().shutdown_host_all(timeout=3.0)
    except Exception as exc:
        _log(f"bridge managed process shutdown failed reason={reason} error={exc}")

    state = get_state()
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
            _log(f"bridge runtime session cleanup failed reason={reason} error={exc}")
        if stop_transport is not None:
            try:
                stop_transport(state)
            except Exception as exc:
                _log(f"bridge runtime chat stream stop failed reason={reason} error={exc}")

    try:
        from application.memory.manage_memories import shutdown_memory_runtime

        shutdown_memory_runtime()
    except Exception as exc:
        _log(f"bridge runtime memory shutdown failed reason={reason} error={exc}")

    try:
        from application.knowledge.runtime import shutdown_knowledge_runtime

        shutdown_knowledge_runtime()
    except Exception as exc:
        _log(f"bridge runtime knowledge shutdown failed reason={reason} error={exc}")

    try:
        from application.runtime.bridge_bootstrap import close_bridge_session_stores

        close_bridge_session_stores()
    except Exception as exc:
        _log(f"bridge runtime session store shutdown failed reason={reason} error={exc}")

    if services is not None and callable(close_runtimes):
        try:
            services.close()
        except Exception as exc:
            _log(f"bridge runtime stores shutdown failed reason={reason} error={exc}")

    _log(f"bridge runtime shutdown completed reason={reason}")
