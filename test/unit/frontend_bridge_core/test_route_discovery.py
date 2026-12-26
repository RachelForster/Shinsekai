"""Unit tests for explicit bridge route package discovery."""

from __future__ import annotations

from pathlib import Path
import sys
import pytest

from frontend_bridge_core.routes.api import _API_ROUTER
from frontend_bridge_core.routes.discovery import discover_api_routes
from frontend_bridge_core.routes.router import JsonResponse, Route, Router

pytestmark = pytest.mark.unit


def test_discover_api_routes_loads_all_bridge_route_modules_into_router() -> None:
    routes = discover_api_routes()
    assert len(routes) == len(_API_ROUTER.routes)
    assert len(routes) >= 100
    assert _API_ROUTER.match("GET", "/api/health") is not None
    assert _API_ROUTER.match("GET", "/api/characters") is not None
    assert _API_ROUTER.match("GET", "/api/plugins") is not None
    assert _API_ROUTER.match("GET", "/api/agent/tasks") is not None


def test_discover_api_routes_supports_routes_and_upper_name_exports(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pkg_name = "_tmp_route_discovery_pkg"
    pkg_dir = tmp_path / pkg_name
    pkg_dir.mkdir()
    (pkg_dir / "__init__.py").write_text("", encoding="utf-8")
    (pkg_dir / "alpha_routes.py").write_text(
        "from frontend_bridge_core.routes.router import JsonResponse, Route\n"
        "ROUTES = (Route(frozenset({'GET'}), '/api/alpha', lambda _req: JsonResponse({'ok': True})),)\n",
        encoding="utf-8",
    )
    (pkg_dir / "beta_routes.py").write_text(
        "from frontend_bridge_core.routes.router import JsonResponse, Route\n"
        "BETA_ROUTES = (Route(frozenset({'POST'}), '/api/beta', lambda _req: JsonResponse({'ok': True})),)\n",
        encoding="utf-8",
    )
    (pkg_dir / "helper.py").write_text("IGNORED = True\n", encoding="utf-8")

    monkeypatch.syspath_prepend(str(tmp_path))
    try:
        discovered = discover_api_routes(pkg_name)
        assert [route.pattern for route in discovered] == ["/api/alpha", "/api/beta"]
        router = Router(discovered)
        assert isinstance(router.match("GET", "/api/alpha").route, Route)
        assert router.match("POST", "/api/beta") is not None
    finally:
        for mod in list(sys.modules):
            if mod == pkg_name or mod.startswith(f"{pkg_name}."):
                sys.modules.pop(mod, None)


def test_discover_api_routes_rejects_missing_or_invalid_exports(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pkg_name = "_tmp_bad_route_discovery_pkg"
    pkg_dir = tmp_path / pkg_name
    pkg_dir.mkdir()
    (pkg_dir / "__init__.py").write_text("", encoding="utf-8")
    bad_file = pkg_dir / "broken_routes.py"
    bad_file.write_text("OTHER = ()\n", encoding="utf-8")

    monkeypatch.syspath_prepend(str(tmp_path))
    try:
        with pytest.raises(ValueError, match="must define 'ROUTES' or 'BROKEN_ROUTES'"):
            discover_api_routes(pkg_name)

        sys.modules.pop(f"{pkg_name}.broken_routes", None)
        bad_file.write_text("ROUTES = ('not-a-route',)\n", encoding="utf-8")
        with pytest.raises(TypeError, match="must be a Route"):
            discover_api_routes(pkg_name)
    finally:
        for mod in list(sys.modules):
            if mod == pkg_name or mod.startswith(f"{pkg_name}."):
                sys.modules.pop(mod, None)
