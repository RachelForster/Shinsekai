"""Shared cached TTS runtime initialization and silent warmup for host AI callers."""

from __future__ import annotations

from pathlib import Path
import threading
from typing import Any

from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from config.providers.tts_cloud import cloud_tts_requires_api_key, is_cloud_tts_provider
from core.storage.layout import StorageLayout
from sdk.exception import AppError

_TTS_CACHE_LOCK = threading.Lock()
_CACHED_SIGNATURE: tuple[str, str, str] | None = None
_CACHED_MANAGER: Any = None


def reset_gateway_tts_cache() -> None:
    """Release the cached gateway TTS manager instance (intended for unit tests)."""
    global _CACHED_MANAGER, _CACHED_SIGNATURE
    with _TTS_CACHE_LOCK:
        old = _CACHED_MANAGER
        _CACHED_MANAGER = None
        _CACHED_SIGNATURE = None
    if old is not None:
        shutdown = getattr(old, "shutdown", None)
        if callable(shutdown):
            try:
                shutdown(stop_server=False)
            except Exception:
                pass


def resolve_tts_runtime_config(
    config: Any,
    *,
    project_root: str | Path | None = None,
) -> tuple[str, str, dict[str, Any], StorageLayout, Path, bool]:
    """Resolve active TTS provider settings, credentials, and cache directories."""
    getter = getattr(config, "get_gpt_sovits_config", None)
    url, work_path, raw_provider = getter() if callable(getter) else ("", "", "")
    provider = str(raw_provider or "").strip()
    if not provider or provider.casefold() == "none":
        raise AppError(
            "ai_gateway.tts_not_configured",
            fallback_message="No TTS provider is configured.",
            http_status=503,
        )

    api_config = getattr(getattr(config, "config", None), "api_config", None)
    merger = getattr(config, "merged_tts_factory_kwargs", None)
    base_kwargs = {"gpt_sovits_work_path": work_path, "tts_server_url": url}
    factory_kwargs = merger(provider, base_kwargs) if callable(merger) else base_kwargs
    if cloud_tts_requires_api_key(
        api_config,
        provider,
        base_url=str(factory_kwargs.get("base_url") or ""),
    ) and not str(factory_kwargs.get("api_key") or "").strip():
        raise AppError(
            "ai_gateway.tts_api_key_required",
            params={"provider": provider},
            fallback_message=f"Cloud TTS provider {provider!r} requires an API key.",
            http_status=503,
        )

    layout = (
        StorageLayout(project_root)
        if project_root is not None and str(project_root).strip()
        else StorageLayout.from_env()
    )
    layout.runtime_dir.mkdir(parents=True, exist_ok=True)
    audio_cache_dir = layout.cache_dir / "audio_gateway"
    audio_cache_dir.mkdir(parents=True, exist_ok=True)
    return provider, url, factory_kwargs, layout, audio_cache_dir, is_cloud_tts_provider(provider)


def get_or_create_tts_manager(
    *,
    provider: str,
    url: str,
    factory_kwargs: dict[str, Any],
    audio_cache_dir: Path,
    adapter_factory: Any = None,
) -> Any:
    """Create or reuse cached TTSManager and ensure its adapter/server is ready."""
    global _CACHED_MANAGER, _CACHED_SIGNATURE
    from ai.tts.tts_manager import TTSManager

    factory = adapter_factory
    if factory is None:
        configure_builtin_runtime_adapters()
        from ai.tts.tts_manager import TTSAdapterFactory

        factory = TTSAdapterFactory

    signature = (provider, repr(sorted(factory_kwargs.items())), str(audio_cache_dir))
    old_manager: Any = None
    manager: Any = None
    try:
        if _CACHED_MANAGER is None or _CACHED_SIGNATURE != signature:
            old_manager = _CACHED_MANAGER
            adapter = factory.create_adapter(
                adapter_name=provider,
                wait_until_ready=True,
                **factory_kwargs,
            )
            adapter.wait_until_ready(timeout_seconds=30)
            manager = TTSManager(
                tts_server_url=url or "http://127.0.0.1:9880/",
                audio_cache_dir=audio_cache_dir,
                unique_cache_files=True,
            )
            manager.set_tts_adapter(adapter)
            _CACHED_MANAGER = manager
            _CACHED_SIGNATURE = signature
        else:
            manager = _CACHED_MANAGER
            if manager.tts_adapter is not None:
                manager.tts_adapter.wait_until_ready(timeout_seconds=30)
    finally:
        if old_manager is not None and old_manager is not _CACHED_MANAGER:
            shutdown = getattr(old_manager, "shutdown", None)
            if callable(shutdown):
                try:
                    shutdown(stop_server=False)
                except Exception:
                    pass
    return manager


def warmup_gateway_tts(
    *,
    config: Any,
    project_root: str | Path | None = None,
    adapter_factory: Any = None,
) -> tuple[bool, str]:
    """Silently warm up configured TTS backend (e.g. start hidden local server) without synthesis."""
    try:
        provider, url, factory_kwargs, layout, audio_cache_dir, is_remote = (
            resolve_tts_runtime_config(config, project_root=project_root)
        )
    except AppError:
        return False, ""

    from filelock import FileLock

    file_lock = None if is_remote else FileLock(str(layout.runtime_dir / "ai_gateway_tts.lock"))
    with _TTS_CACHE_LOCK:
        lock_ctx = file_lock if file_lock is not None else threading.Lock()
        with lock_ctx:
            get_or_create_tts_manager(
                provider=provider,
                url=url,
                factory_kwargs=factory_kwargs,
                audio_cache_dir=audio_cache_dir,
                adapter_factory=adapter_factory,
            )
    return True, provider


__all__ = [
    "_TTS_CACHE_LOCK",
    "get_or_create_tts_manager",
    "reset_gateway_tts_cache",
    "resolve_tts_runtime_config",
    "warmup_gateway_tts",
]
