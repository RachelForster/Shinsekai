"""Explicit package discovery for built-in ``@tool`` modules under ``ai.tools``."""

from __future__ import annotations

from collections.abc import Collection
import importlib
import pkgutil
from types import ModuleType

from sdk.desktop_only import is_mobile

DESKTOP_ONLY_TOOL_MODULES: frozenset[str] = frozenset({"memory_tools"})
"""Built-in tool modules skipped on embedded mobile runtimes."""

MANUAL_TOOL_MODULES: frozenset[str] = frozenset({"agent_tools"})
"""Tool modules registered per-session rather than through ``@tool`` auto-discovery."""

EXTRA_BUILTIN_TOOL_MODULES: frozenset[str] = frozenset({"tool_search"})
"""Built-in tool modules whose names do not end with ``_tools``."""


def _is_builtin_tool_module(name: str) -> bool:
    if name.startswith("_") or name in MANUAL_TOOL_MODULES:
        return False
    return name.endswith("_tools") or name in EXTRA_BUILTIN_TOOL_MODULES


def list_builtin_tool_modules(
    package: ModuleType | str = "ai.tools",
    *,
    include_desktop_only: bool | None = None,
    skip_modules: Collection[str] = (),
) -> tuple[str, ...]:
    """Return sorted module short names eligible for built-in tool loading."""
    pkg = importlib.import_module(package) if isinstance(package, str) else package
    pkg_path = getattr(pkg, "__path__", None)
    if pkg_path is None:
        raise ValueError(f"{getattr(pkg, '__name__', pkg)!r} is not a Python package")

    allow_desktop = (not is_mobile()) if include_desktop_only is None else bool(include_desktop_only)
    skipped = set(skip_modules)
    if not allow_desktop:
        skipped.update(DESKTOP_ONLY_TOOL_MODULES)

    return tuple(
        mod_info.name
        for mod_info in sorted(pkgutil.iter_modules(pkg_path), key=lambda item: item.name)
        if _is_builtin_tool_module(mod_info.name) and mod_info.name not in skipped
    )


def discover_builtin_tools(
    package: ModuleType | str = "ai.tools",
    *,
    include_desktop_only: bool | None = None,
    skip_modules: Collection[str] = (),
) -> tuple[str, ...]:
    """Import all built-in tool modules in ``package`` so their ``@tool`` declarations register."""
    pkg = importlib.import_module(package) if isinstance(package, str) else package
    imported: list[str] = []
    for short_name in list_builtin_tool_modules(
        pkg,
        include_desktop_only=include_desktop_only,
        skip_modules=skip_modules,
    ):
        full_name = f"{pkg.__name__}.{short_name}"
        importlib.import_module(full_name)
        imported.append(full_name)
    return tuple(imported)


__all__ = [
    "DESKTOP_ONLY_TOOL_MODULES",
    "EXTRA_BUILTIN_TOOL_MODULES",
    "MANUAL_TOOL_MODULES",
    "discover_builtin_tools",
    "list_builtin_tool_modules",
]
