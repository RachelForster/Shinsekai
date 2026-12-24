"""运行时的模型形象格式注册表。

内置格式通过 :func:`register_adapter` 注册；插件通过 sdk 的
``register_avatar_format`` 贡献，由插件宿主调用
:func:`configure_registered_formats` 汇入。共享代码只通过
:func:`adapter_for` / :func:`capabilities_for` 查询，不直接 import 具体格式。
"""

from __future__ import annotations

import importlib
import logging
import pkgutil
import threading
from collections.abc import Callable, Iterable
from types import ModuleType
from typing import TypeVar

from sdk.adapters import (
    AvatarFormatContribution,
    ModelAssetAdapter,
    ModelCapabilities,
)

logger = logging.getLogger(__name__)

_STATIC_AVATAR_TYPE = "static"
_BUILTIN_FORMAT_ATTR = "__shinsekai_builtin_avatar_format__"

A = TypeVar("A", bound=ModelAssetAdapter)

_lock = threading.RLock()
_builtin: dict[str, ModelAssetAdapter] = {}
_plugin: dict[str, ModelAssetAdapter] = {}


def builtin_avatar_format(cls: type[A]) -> type[A]:
    """Mark a built-in ``ModelAssetAdapter`` subclass for package auto-discovery."""
    setattr(cls, _BUILTIN_FORMAT_ATTR, True)
    return cls


def discover_builtin_avatar_formats(
    package: ModuleType | str = "core.media.avatar",
) -> tuple[type[ModelAssetAdapter], ...]:
    """Discover ``@builtin_avatar_format`` subclasses inside ``package`` sorted by ``format_id``."""
    pkg = importlib.import_module(package) if isinstance(package, str) else package
    pkg_path = getattr(pkg, "__path__", None)
    if pkg_path is None:
        raise ValueError(f"{getattr(pkg, '__name__', pkg)!r} is not a Python package")

    found: dict[str, type[ModelAssetAdapter]] = {}
    for mod_info in sorted(pkgutil.iter_modules(pkg_path), key=lambda item: item.name):
        if mod_info.name.startswith("_") or mod_info.name == "registry":
            continue
        module = importlib.import_module(f"{pkg.__name__}.{mod_info.name}")
        for obj in list(vars(module).values()):
            if getattr(obj, "__module__", None) != module.__name__:
                continue
            if not getattr(obj, "__dict__", {}).get(_BUILTIN_FORMAT_ATTR):
                continue
            if not isinstance(obj, type) or not issubclass(obj, ModelAssetAdapter):
                raise TypeError(
                    f"@builtin_avatar_format requires a ModelAssetAdapter subclass, got {obj!r}"
                )
            format_id = _normalize_format_id(getattr(obj, "format_id", ""))
            if not format_id or format_id == _STATIC_AVATAR_TYPE:
                raise ValueError(f"Invalid built-in avatar format_id on {module.__name__}.{obj.__qualname__}")
            existing = found.get(format_id)
            if existing is not None and existing is not obj:
                raise ValueError(
                    f"Duplicate built-in avatar format {format_id!r}: "
                    f"{existing.__module__}.{existing.__qualname__} and {module.__name__}.{obj.__qualname__}"
                )
            found[format_id] = obj
    return tuple(found[key] for key in sorted(found))


def configure_builtin_formats() -> None:
    """Explicit composition entry; harmless when both bridge and chat initialize."""
    adapter_classes = discover_builtin_avatar_formats()
    with _lock:
        for adapter_cls in adapter_classes:
            format_id = _normalize_format_id(getattr(adapter_cls, "format_id", ""))
            if format_id not in _builtin:
                register_adapter(adapter_cls())


def _normalize_format_id(format_id: object) -> str:
    return str(format_id or "").strip().lower()


def register_adapter(adapter: ModelAssetAdapter) -> None:
    """注册一个内置格式 adapter（PR B/C 的各格式在模块导入时调用）。"""
    format_id = _normalize_format_id(getattr(adapter, "format_id", ""))
    if not format_id:
        raise ValueError("avatar adapter requires a non-empty format_id")
    if format_id == _STATIC_AVATAR_TYPE:
        raise ValueError("'static' is a reserved avatar type")
    with _lock:
        if format_id in _builtin or format_id in _plugin:
            raise ValueError(f"duplicate avatar format: {format_id}")
        _builtin[format_id] = adapter


def configure_registered_formats(
    contributions: Iterable[AvatarFormatContribution],
) -> None:
    """原子替换插件提供的格式集合（由插件宿主调用）。"""
    registered: dict[str, ModelAssetAdapter] = {}
    for contribution in contributions:
        format_id = _normalize_format_id(contribution.format_id)
        if not format_id or format_id == _STATIC_AVATAR_TYPE:
            logger.error("invalid avatar format: %r", contribution.format_id)
            continue
        if format_id in registered:
            logger.error("duplicate avatar format: %s", format_id)
            continue
        with _lock:
            if format_id in _builtin:
                logger.error("avatar format conflicts with builtin: %s", format_id)
                continue
        try:
            adapter = contribution.factory()
            if not isinstance(adapter, ModelAssetAdapter):
                raise TypeError("avatar factory must return a ModelAssetAdapter")
            if _normalize_format_id(adapter.format_id) != format_id:
                raise ValueError(
                    f"avatar format mismatch: registered {format_id!r}, "
                    f"adapter declares {adapter.format_id!r}"
                )
        except Exception:
            logger.exception(
                "avatar format factory failed for %r",
                contribution.format_id,
            )
            continue
        registered[format_id] = adapter
    with _lock:
        _plugin.clear()
        _plugin.update({key: value for key, value in registered.items() if key not in _builtin})


def adapter_for(format_id: str) -> ModelAssetAdapter:
    """按格式 id 返回 adapter；未知 id 抛 KeyError。"""
    key = _normalize_format_id(format_id)
    with _lock:
        adapter = _builtin.get(key)
        if adapter is None:
            adapter = _plugin.get(key)
    if adapter is None:
        raise KeyError(f"unknown avatar format: {format_id}")
    return adapter


def registered_format_ids() -> tuple[str, ...]:
    with _lock:
        keys = set(_builtin) | set(_plugin)
    return tuple(sorted(keys))


def capabilities_for(format_id: str) -> ModelCapabilities:
    return adapter_for(format_id).capabilities


def is_registered_format(format_id: str) -> bool:
    key = _normalize_format_id(format_id)
    with _lock:
        return key in _builtin or key in _plugin


def _reset_for_tests() -> None:
    """仅测试使用：清空内置与插件注册表。"""
    with _lock:
        _builtin.clear()
        _plugin.clear()
