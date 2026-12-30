"""Mutable application state shared by transport adapters and use cases."""

from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any
from application.media.resource_urls import ResourceUrls, UnconfiguredResourceUrls
from application.runtime.services import ApplicationServices

if TYPE_CHECKING:
    from application.chat.host.mobile_access import MobileAccessPort


DEFAULT_PLUGIN_LOAD_WAIT_TIMEOUT_SEC = 5.0


def _default_project_root_dir() -> str:
    raw = (
        os.environ.get("SHINSEKAI_PROJECT_ROOT", "").strip()
        or os.environ.get("EASYAI_PROJECT_ROOT", "").strip()
    )
    try:
        candidate = Path(raw).expanduser() if raw else Path.cwd()
        return str(candidate.resolve(strict=False))
    except (OSError, RuntimeError, ValueError):
        return raw or "."


@dataclass
class BridgeState:
    config_manager: Any
    character_manager: Any
    background_manager: Any
    template_generator: Any
    task_lock: threading.Lock = field(default_factory=threading.Lock)
    tasks: dict[str, dict[str, Any]] = field(default_factory=dict)
    template_dir_path: str = "./data/character_templates"
    history_dir: str = "./data/chat_history"
    frontend_dist_dir: str = ""
    app_root_dir: str = ""
    auth_token: str = ""
    chat_session: dict[str, Any] = field(default_factory=dict)
    chat_stream: Any = None
    mobile_access_service: MobileAccessPort | None = None
    chat_runtime_lock: threading.Lock = field(default_factory=threading.Lock)
    chat_lifecycle_lock: Any = field(default_factory=threading.RLock, kw_only=True)
    chat_runtime_closing: bool = False
    chat_session_lifecycle: Any = field(default=None, kw_only=True)
    chat_session_launch_id: str = field(default="", kw_only=True)
    chat_lifecycle_error: str = field(default="", kw_only=True)
    chat_task_scope: Any = field(default=None, kw_only=True)
    """The conversation and branch the launched chat delegates from (set at each launch)."""
    voice_design_samples: dict[str, Any] = field(default_factory=dict, repr=False, kw_only=True)
    voice_design_lock: threading.Lock = field(default_factory=threading.Lock, kw_only=True)
    voice_design_busy: tuple[str, str, str] | None = field(default=None, kw_only=True)
    voice_design_cancelled: bool = field(default=False, kw_only=True)
    character_talk: Any = field(default=None, kw_only=True)
    """The small window's conversation (``application.characters.talk_to_character``)."""
    history_download_lock: threading.Lock = field(default_factory=threading.Lock)
    history_download_capabilities: dict[str, tuple[str, float]] = field(default_factory=dict)
    chat_init_lock: threading.Lock = field(default_factory=threading.Lock)
    chat_init_task_id: str = ""
    plugin_load_lock: threading.Lock = field(default_factory=threading.Lock)
    plugin_load_status: str = "idle"
    plugin_load_error: str = ""
    plugin_load_started_at: float = 0.0
    plugin_load_completed_at: float = 0.0
    story_session: Any = None
    story_cast_service: Any = field(default=None, kw_only=True)
    story_import_tokens: Any = field(default=None, kw_only=True)
    story_scene_service: Any = field(default=None, kw_only=True)
    story_generation_service: Any = field(default=None, kw_only=True)
    reminder_presenter: Any = field(default=None, kw_only=True)
    resource_urls: ResourceUrls = field(default_factory=UnconfiguredResourceUrls, kw_only=True)
    stores: Any = field(default=None, kw_only=True)
    services: ApplicationServices = field(default_factory=ApplicationServices, kw_only=True)
    task_cancel_callbacks: dict[str, list[Any]] = field(default_factory=dict, kw_only=True)
    task_threads: dict[str, threading.Thread] = field(default_factory=dict, kw_only=True)
    plugin_load_scheduled: bool = field(default=False, kw_only=True)
    plugin_load_done: threading.Event = field(default_factory=threading.Event, kw_only=True)
    # Keep this field last so positional construction by older integrations remains compatible.
    project_root_dir: str = field(default_factory=_default_project_root_dir)


def _jsonify(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, list):
        return [_jsonify(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _jsonify(item) for key, item in value.items()}
    return value


def mark_plugin_load_scheduled(state: Any) -> None:
    """Record that background plugin loading has been scheduled before it starts."""
    lock = getattr(state, "plugin_load_lock", None)
    done = getattr(state, "plugin_load_done", None)
    if lock is None or done is None:
        return
    with lock:
        if getattr(state, "plugin_load_status", "idle") in {"ready", "error"}:
            return
        state.plugin_load_scheduled = True
        done.clear()


def set_plugin_load_status(
    state: BridgeState,
    status: str,
    *,
    error: str = "",
) -> None:
    now = time.time()
    done = getattr(state, "plugin_load_done", None)
    with state.plugin_load_lock:
        state.plugin_load_status = status
        state.plugin_load_error = error
        if status == "idle":
            state.plugin_load_scheduled = False
            if done is not None:
                done.clear()
        elif status == "loading":
            state.plugin_load_scheduled = True
            state.plugin_load_started_at = now
            state.plugin_load_completed_at = 0.0
            if done is not None:
                done.clear()
        elif status in {"ready", "error"}:
            state.plugin_load_completed_at = now
            if done is not None:
                done.set()


def wait_for_plugin_load(
    state: Any,
    *,
    timeout: float | None = None,
) -> str:
    """Wait briefly for scheduled/in-progress plugin loading so UI queries see plugins."""
    lock = getattr(state, "plugin_load_lock", None)
    done = getattr(state, "plugin_load_done", None)
    if lock is None or done is None:
        return str(getattr(state, "plugin_load_status", "idle") or "idle")
    with lock:
        status = str(getattr(state, "plugin_load_status", "idle") or "idle")
        scheduled = bool(getattr(state, "plugin_load_scheduled", False))
        if status in {"ready", "error"} or (status == "idle" and not scheduled):
            return status
    wait_timeout = DEFAULT_PLUGIN_LOAD_WAIT_TIMEOUT_SEC if timeout is None else timeout
    done.wait(timeout=max(0.0, float(wait_timeout)))
    with lock:
        return str(getattr(state, "plugin_load_status", "idle") or "idle")


def plugin_load_snapshot(state: BridgeState) -> dict[str, Any]:
    with state.plugin_load_lock:
        started_at = state.plugin_load_started_at
        completed_at = state.plugin_load_completed_at
        status = state.plugin_load_status
        error = state.plugin_load_error
    now = time.time()
    elapsed = 0.0
    if started_at > 0:
        end = completed_at if completed_at > 0 else now
        elapsed = max(0.0, end - started_at)
    return {
        "status": status,
        "error": error,
        "startedAt": started_at,
        "completedAt": completed_at,
        "elapsedSec": round(elapsed, 3),
    }
