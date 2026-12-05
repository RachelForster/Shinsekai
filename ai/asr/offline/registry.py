"""Offline ASR adapter registry, discovery, and cached shared-instance helpers."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import threading
from typing import Any

from core.adapters import AdapterRegistration, AdapterRegistry, discover_builtin_adapters
from sdk.adapters.asr import OfflineASRAdapter

DEFAULT_OFFLINE_ASR_PROVIDER = "sensevoice"

_CACHE_LOCK = threading.Lock()
_INSTANCE_CACHE: dict[tuple[str, int], OfflineASRAdapter] = {}


def _normalize_offline_asr_key(key: str) -> str:
    raw = str(key or "").strip().lower().replace("-", "_")
    if raw in {"sensevoice", "sense_voice"}:
        return "sensevoice"
    return raw


def configure_builtin_offline_asr_adapters(
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
) -> None:
    """Auto-discover and register all built-in offline ASR adapters from ``ai.asr.offline``."""
    target = registry if registry is not None else _DEFAULT_REGISTRY
    discover_builtin_adapters("ai.asr.offline", target, skip_modules=("registry",))


def create_offline_asr_adapter_registry(
    *,
    include_builtins: bool = True,
) -> AdapterRegistry[OfflineASRAdapter]:
    """Create a standalone offline ASR adapter registry."""
    registry: AdapterRegistry[OfflineASRAdapter] = AdapterRegistry(
        "OfflineASR",
        key_normalizer=_normalize_offline_asr_key,
        builtin_registrar=(
            configure_builtin_offline_asr_adapters if include_builtins else None
        ),
    )
    if include_builtins:
        registry.configure_builtins()
    return registry


_DEFAULT_REGISTRY: AdapterRegistry[OfflineASRAdapter] = AdapterRegistry(
    "OfflineASR",
    key_normalizer=_normalize_offline_asr_key,
    builtin_registrar=configure_builtin_offline_asr_adapters,
)


def get_offline_asr_adapter_registry() -> AdapterRegistry[OfflineASRAdapter]:
    """Return the process-wide default offline ASR adapter registry."""
    return _DEFAULT_REGISTRY


def register_offline_asr_adapter(
    provider_slug: str,
    adapter_cls: type[OfflineASRAdapter] | Callable[..., OfflineASRAdapter],
    *,
    label: str = "",
    order: int = 100,
    default_kwargs: Mapping[str, Any] | None = None,
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
) -> AdapterRegistration[OfflineASRAdapter]:
    """Register an offline ASR adapter class/factory onto ``registry`` (or default)."""
    target = registry if registry is not None else _DEFAULT_REGISTRY
    return target.register(
        provider_slug,
        adapter_cls,
        label=label,
        order=order,
        default_kwargs=default_kwargs,
    )


def configure_registered_offline_asr_adapters(
    adapters: Mapping[str, Any],
    *,
    allow_override_builtin: bool = True,
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
) -> None:
    """Atomically replace plugin-provided offline ASR adapters."""
    target = registry if registry is not None else _DEFAULT_REGISTRY
    target.configure_plugins(adapters, allow_override_builtin=allow_override_builtin)


def list_offline_asr_adapters(
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
) -> tuple[AdapterRegistration[OfflineASRAdapter], ...]:
    """Return all registered offline ASR entries in deterministic order."""
    target = registry if registry is not None else _DEFAULT_REGISTRY
    return target.entries()


def create_offline_asr_adapter(
    provider_slug: str = DEFAULT_OFFLINE_ASR_PROVIDER,
    *,
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
    **kwargs: Any,
) -> OfflineASRAdapter:
    """Instantiate a registered offline ASR adapter for ``provider_slug``."""
    active_registry = registry if registry is not None else _DEFAULT_REGISTRY
    return active_registry.create(provider_slug, **kwargs)


def get_offline_asr_adapter(
    provider_slug: str = DEFAULT_OFFLINE_ASR_PROVIDER,
    *,
    update_task: Callable[..., None] | None = None,
    registry: AdapterRegistry[OfflineASRAdapter] | None = None,
) -> OfflineASRAdapter:
    """Return a shared lazy-initialized offline ASR adapter for the default registry."""
    if registry is not None:
        extra = {"update_task": update_task} if update_task is not None else {}
        return create_offline_asr_adapter(provider_slug, registry=registry, **extra)

    norm_key = _DEFAULT_REGISTRY.normalize_key(provider_slug)
    reg = _DEFAULT_REGISTRY.get_registration(norm_key)
    if reg is None:
        return create_offline_asr_adapter(provider_slug, registry=_DEFAULT_REGISTRY)

    resolved = reg.resolve_class()
    cache_key = (norm_key, id(resolved))
    with _CACHE_LOCK:
        instance = _INSTANCE_CACHE.get(cache_key)
        if instance is None:
            extra = {"update_task": update_task} if update_task is not None else {}
            instance = create_offline_asr_adapter(
                provider_slug, registry=_DEFAULT_REGISTRY, **extra
            )
            _INSTANCE_CACHE[cache_key] = instance
        elif update_task is not None and hasattr(instance, "_update_task"):
            instance._update_task = update_task
        return instance


def reset_cached_offline_asr_adapters() -> None:
    """Clear the cached shared offline ASR adapter instances (for unit tests)."""
    with _CACHE_LOCK:
        _INSTANCE_CACHE.clear()


__all__ = [
    "DEFAULT_OFFLINE_ASR_PROVIDER",
    "configure_builtin_offline_asr_adapters",
    "configure_registered_offline_asr_adapters",
    "create_offline_asr_adapter",
    "create_offline_asr_adapter_registry",
    "get_offline_asr_adapter",
    "get_offline_asr_adapter_registry",
    "list_offline_asr_adapters",
    "register_offline_asr_adapter",
    "reset_cached_offline_asr_adapters",
]
