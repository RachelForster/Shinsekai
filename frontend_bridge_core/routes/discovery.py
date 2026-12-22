"""Explicit package discovery for HTTP bridge route modules.

Any non-private ``*_routes.py`` module in ``frontend_bridge_core.routes`` is
discovered in deterministic alphabetical order and contributes its routes via
either a ``ROUTES`` attribute or the conventional ``<MODULE_NAME_UPPER>``
attribute (e.g. ``chat_routes.py`` -> ``CHAT_ROUTES``).
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
import importlib
import pkgutil
from types import ModuleType

from frontend_bridge_core.routes.router import Route

_ROUTES_SUFFIX = "_routes"


def _extract_module_routes(module: ModuleType, module_short_name: str) -> tuple[Route, ...]:
    namespace = vars(module)
    if "ROUTES" in namespace:
        attr_name = "ROUTES"
        raw = namespace["ROUTES"]
    else:
        attr_name = module_short_name.upper()
        if attr_name not in namespace:
            raise ValueError(
                f"Route module {module.__name__!r} must define 'ROUTES' or {attr_name!r}"
            )
        raw = namespace[attr_name]

    if isinstance(raw, (str, bytes)) or not isinstance(raw, Iterable):
        raise TypeError(
            f"{module.__name__}.{attr_name} must be an iterable of Route instances, got {type(raw).__name__}"
        )

    routes: list[Route] = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, Route):
            raise TypeError(
                f"{module.__name__}.{attr_name}[{index}] must be a Route, got {type(entry).__name__}"
            )
        routes.append(entry)
    return tuple(routes)


def discover_api_routes(
    package: ModuleType | str = "frontend_bridge_core.routes",
    *,
    skip_modules: Collection[str] = (),
) -> tuple[Route, ...]:
    """Import ``*_routes`` submodules in ``package`` and return all declared routes."""
    pkg = importlib.import_module(package) if isinstance(package, str) else package
    pkg_path = getattr(pkg, "__path__", None)
    if pkg_path is None:
        raise ValueError(f"{getattr(pkg, '__name__', pkg)!r} is not a Python package")

    skipped = set(skip_modules)
    collected: list[Route] = []
    for mod_info in sorted(pkgutil.iter_modules(pkg_path), key=lambda item: item.name):
        name = mod_info.name
        if name.startswith("_") or not name.endswith(_ROUTES_SUFFIX) or name in skipped:
            continue
        module = importlib.import_module(f"{pkg.__name__}.{name}")
        collected.extend(_extract_module_routes(module, name))
    return tuple(collected)


__all__ = ["discover_api_routes"]
