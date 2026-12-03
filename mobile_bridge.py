"""Mobile (Chaquopy) entry point for the embedded bridge & chat runtime.

Called from Kotlin via ``Python.getInstance().getModule("mobile_bridge")``.
This module must stay importable with only the ``mobile-ai`` pure-Python
dependency set (no numpy/onnxruntime/huggingface/tiktoken/pygame).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any


def configure_mobile_env(
    project_root: str | None = None,
    source_root: str | None = None,
) -> dict[str, str]:
    """Configure mobile runtime environment defaults before loading workflows."""
    os.environ.setdefault("SHINSEKAI_RUNTIME_TARGET", "mobile")
    if source_root:
        os.environ["SHINSEKAI_SOURCE_ROOT"] = str(source_root)
    else:
        os.environ.setdefault(
            "SHINSEKAI_SOURCE_ROOT", str(Path(__file__).resolve().parent)
        )
    if project_root:
        os.environ["SHINSEKAI_PROJECT_ROOT"] = str(project_root)
    return {
        "SHINSEKAI_RUNTIME_TARGET": os.environ["SHINSEKAI_RUNTIME_TARGET"],
        "SHINSEKAI_SOURCE_ROOT": os.environ["SHINSEKAI_SOURCE_ROOT"],
        "SHINSEKAI_PROJECT_ROOT": os.environ.get("SHINSEKAI_PROJECT_ROOT", ""),
    }


def _resolve_headless_workflow_path() -> str:
    from core.paths import resource_path

    rel = "assets/system/workflow/headless.yaml"
    candidate = resource_path(rel)
    if candidate.is_file():
        return str(candidate)
    fallback = Path(__file__).resolve().parent / rel
    if fallback.is_file():
        return str(fallback)
    return str(candidate)


def build_headless_workflow(
    project_root: str | None = None,
    source_root: str | None = None,
) -> dict[str, Any]:
    """Build the headless three-thread workflow and return its handles."""
    configure_mobile_env(project_root=project_root, source_root=source_root)

    from application.runtime.workflow import (
        build_runtime_workflow,
        get_chat_workflow_handles,
    )
    from core.messaging.queue import ClearableQueue

    workflow = build_runtime_workflow(
        workflow_path=_resolve_headless_workflow_path(),
        queue_factory=ClearableQueue,
    )
    handles = get_chat_workflow_handles(workflow)
    return {
        "workflow": workflow,
        "input_queue": handles.input_queue,
        "dialog_queue": handles.dialog_queue,
        "presentation_queue": handles.presentation_queue,
    }


def smoke(project_root: str | None = None) -> str:
    """Return a short status string proving the mobile runtime imports."""
    built = build_headless_workflow(project_root=project_root)
    return (
        "mobile-runtime-ok "
        f"input={built['input_queue'] is not None} "
        f"dialog={built['dialog_queue'] is not None} "
        f"presentation={built['presentation_queue'] is not None}"
    )


def start_bridge_server(
    project_root: str | None = None,
    *,
    source_root: str | None = None,
    host: str = "127.0.0.1",
    port: int = 0,
    auth_token: str | None = None,
    start_agent: bool = False,
) -> dict[str, Any]:
    """Start (or reuse) the embedded loopback HTTP/WebSocket bridge server."""
    configured = configure_mobile_env(project_root=project_root, source_root=source_root)
    resolved_root = configured["SHINSEKAI_PROJECT_ROOT"] or project_root
    from frontend_bridge_core.mobile_server import start_embedded_bridge

    return start_embedded_bridge(
        resolved_root,
        host=host,
        port=port,
        auth_token=auth_token,
        start_agent=start_agent,
    )


def get_bridge_info() -> dict[str, Any] | None:
    """Return active loopback bridge endpoint metadata, or None when stopped."""
    from frontend_bridge_core.mobile_server import get_embedded_bridge_info

    return get_embedded_bridge_info()


def stop_bridge_server(reason: str = "mobile shutdown") -> None:
    """Shut down the embedded loopback bridge server cleanly."""
    from frontend_bridge_core.mobile_server import stop_embedded_bridge

    stop_embedded_bridge(reason)


__all__ = [
    "build_headless_workflow",
    "configure_mobile_env",
    "get_bridge_info",
    "smoke",
    "start_bridge_server",
    "stop_bridge_server",
]
