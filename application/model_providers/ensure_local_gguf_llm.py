"""Auto-start local lightweight GGUF LLM runtime when configured with ``llama.cpp``."""

from __future__ import annotations

from collections.abc import Callable
import time
from typing import Any
from urllib.parse import urlparse

from config.llm_defaults import extract_llm_api_credentials, resolve_llm_base_url
from config.perception import GGUF_MODEL_ID
from sdk.desktop_only import is_mobile
from sdk.exception.types import AppError

_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "0.0.0.0", "::1"})


def is_local_gguf_llm_provider(provider: str) -> bool:
    """Return True when ``provider`` targets the bundled local ``llama.cpp`` server."""
    return str(provider or "").strip().casefold() == "llama.cpp"


def _is_local_http_url(base_url: str) -> bool:
    try:
        parsed = urlparse(str(base_url or "").strip())
    except ValueError:
        return False
    hostname = (parsed.hostname or "").strip().lower()
    return parsed.scheme.lower() == "http" and hostname in _LOCAL_HOSTS


def _endpoint_matches(actual: str, target: str) -> bool:
    try:
        left = urlparse(str(actual or "").strip())
        right = urlparse(str(target or "").strip())
    except ValueError:
        return False
    return (left.port or 8091) == (right.port or 8091)


def ensure_local_gguf_llm_ready(
    api_config: Any,
    *,
    provider: str = "",
    base_url: str = "",
    model: str = "",
    timeout_sec: float = 90.0,
    is_cancelled: Callable[[], bool] | None = None,
) -> bool:
    """Ensure the local GGUF inference server is running when using ``llama.cpp`` on desktop."""
    cfg_provider, cfg_model, cfg_base_url, _cfg_key = (
        extract_llm_api_credentials(api_config)
        if api_config is not None
        else ("", "", "", "")
    )
    effective_provider = str(provider or cfg_provider or "").strip()
    if is_mobile() or not is_local_gguf_llm_provider(effective_provider):
        return False

    effective_base_url = (
        str(base_url or "").strip()
        or cfg_base_url
        or resolve_llm_base_url(api_config, effective_provider)
    )
    if not _is_local_http_url(effective_base_url):
        return False

    _effective_model = str(model or cfg_model or "").strip() or GGUF_MODEL_ID
    python_path = str(getattr(api_config, "perception_python_path", "") or "").strip()

    from application.perception.server_launcher import (
        get_perception_server_manager,
        inspect_perception_setup,
    )

    manager = get_perception_server_manager()
    status = manager.status(explicit_python_path=python_path)
    if status.get("running") and _endpoint_matches(
        str(status.get("baseUrl") or ""), effective_base_url
    ):
        return True

    setup = inspect_perception_setup(
        model=GGUF_MODEL_ID,
        python_path=python_path,
        configured_model=GGUF_MODEL_ID,
    )
    if not setup.get("modelCached") or setup.get("status") in {
        "missing_dependency",
        "error",
    }:
        detail = str(setup.get("message") or "").strip()
        raise AppError(
            "local_gguf_not_ready",
            params={"detail": detail} if detail else None,
            fallback_message=detail or "Local GGUF weights or llama-server runtime are not ready.",
            http_status=400,
        )

    if not status.get("starting") or not _endpoint_matches(
        str(status.get("baseUrl") or ""), effective_base_url
    ):
        status = manager.start(
            base_url=effective_base_url,
            model=GGUF_MODEL_ID,
            python_path=python_path,
        )

    deadline = time.monotonic() + max(float(timeout_sec), 1.0)
    while not status.get("running"):
        if is_cancelled is not None and is_cancelled():
            return False
        if status.get("state") == "failed":
            detail = str(status.get("error") or "process exited").strip()
            raise AppError(
                "local_gguf_start_failed",
                params={"detail": detail},
                fallback_message=f"Local GGUF server failed to start: {detail}",
                http_status=500,
            )
        if time.monotonic() >= deadline:
            raise AppError(
                "local_gguf_start_failed",
                params={"detail": f"timeout after {int(max(timeout_sec, 1))}s"},
                fallback_message="Timed out waiting for local GGUF server to start.",
                http_status=504,
            )
        time.sleep(0.25)
        status = manager.status(explicit_python_path=python_path)
    return True


__all__ = ["ensure_local_gguf_llm_ready", "is_local_gguf_llm_provider"]
