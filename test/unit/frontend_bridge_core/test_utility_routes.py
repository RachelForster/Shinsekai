from __future__ import annotations

import json
import threading
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from application.media import open_workflow_folder as workflows
from application.media.capture_screen import CapturedScreen, ScreenCaptureBounds
from application.runtime.state import BridgeState
from frontend_bridge_core.routes import utility_routes
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, BytesResponse
from frontend_bridge_core.routes.utility_routes import UTILITY_ROUTES
from sdk.exception import AppError


def _contracts() -> set[tuple[str, str]]:
    return {
        (method, route.pattern) for route in UTILITY_ROUTES for method in route.methods
    }


def test_utility_route_contracts_remain_stable() -> None:
    assert _contracts() == {
        ("GET", "/api/logs"),
        ("GET", "/api/logs/default"),
        ("POST", "/api/files/asset-folder/open"),
        ("POST", "/api/files/browse"),
        ("POST", "/api/files/t2i-workflows/open"),
        ("POST", "/api/logs/diagnostic-bundle"),
        ("POST", "/api/logs/read"),
        ("POST", "/api/media/screen-capture"),
        ("POST", "/api/media/thumbnails"),
    }


def test_open_workflows_route_opens_only_the_bundled_directory(tmp_path, monkeypatch):
    folder = tmp_path / "ai" / "t2i" / "workflows"
    folder.mkdir(parents=True)
    opened = []

    def open_path(path):
        opened.append(path)
        return {"opened": path}

    monkeypatch.setattr(workflows, "open_local_path", open_path)
    route = next(
        route for route in UTILITY_ROUTES if route.name == "files.open_t2i_workflows"
    )
    request = ApiRequest(
        state=SimpleNamespace(project_root_dir=str(tmp_path)),
        method="POST",
        path=route.pattern,
        query={},
        params={},
        body={"path": "../another-directory"},
    )
    assert route.body_kind is BodyKind.NONE
    assert route.handler(request).data == {"path": folder.resolve().as_posix()}
    assert opened == [str(folder.resolve())]


def test_screen_capture_route_returns_png_for_local_desktop(monkeypatch) -> None:
    calls: list[dict[str, object]] = []

    def fake_capture(**kwargs):
        calls.append(kwargs)
        return CapturedScreen(png_bytes=b"\x89PNG\r\n\x1a\n", width=1920, height=1080)

    monkeypatch.setattr(utility_routes, "capture_desktop_screen", fake_capture)
    route = next(route for route in UTILITY_ROUTES if route.name == "media.screen_capture")
    request = ApiRequest(
        state=SimpleNamespace(),
        method="POST",
        path=route.pattern,
        query={},
        params={},
        body={
            "bbox": {"x": 100, "y": 200, "width": 1920, "height": 1080},
            "maxSide": 2560,
        },
        is_local_desktop=True,
        auth_plugin_id=None,
    )

    response = route.handler(request)
    assert isinstance(response, BytesResponse)
    assert response.data == b"\x89PNG\r\n\x1a\n"
    assert response.content_type == "image/png"
    assert response.headers == {
        "Cache-Control": "no-store",
        "X-Screen-Height": "1080",
        "X-Screen-Width": "1920",
    }
    assert calls == [
        {
            "all_screens": False,
            "bbox": ScreenCaptureBounds(x=100, y=200, width=1920, height=1080),
            "max_side": 2560,
            "point": None,
        }
    ]


@pytest.mark.parametrize(
    ("is_local_desktop", "auth_plugin_id"),
    [
        (False, None),
        (True, "sample-plugin"),
    ],
)
def test_screen_capture_route_rejects_remote_and_plugin_requests(
    is_local_desktop: bool,
    auth_plugin_id: str | None,
) -> None:
    route = next(route for route in UTILITY_ROUTES if route.name == "media.screen_capture")
    request = ApiRequest(
        state=SimpleNamespace(),
        method="POST",
        path=route.pattern,
        query={},
        params={},
        body={},
        is_local_desktop=is_local_desktop,
        auth_plugin_id=auth_plugin_id,
    )

    with pytest.raises(AppError) as exc_info:
        route.handler(request)

    assert exc_info.value.error_code == "screen_capture_local_only"
    assert exc_info.value.http_status == 403


def test_screen_capture_http_roundtrip_and_mobile_rejection(monkeypatch) -> None:
    expected_png = b"\x89PNG\r\n\x1a\nfake-png"
    monkeypatch.setattr(
        utility_routes,
        "capture_desktop_screen",
        lambda **_kwargs: CapturedScreen(
            png_bytes=expected_png, width=1920, height=1080
        ),
    )
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=None,
        template_generator=None,
    )
    state.auth_token = "desktop-test-token"
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{server.server_address[1]}"

    def _post_capture() -> Request:
        return Request(
            f"{base_url}/api/media/screen-capture",
            data=b'{"maxSide": 2560}',
            headers={
                "Content-Type": "application/json",
                "Origin": "http://tauri.localhost",
                "X-Shinsekai-Bridge-Token": state.auth_token,
            },
            method="POST",
        )

    try:
        with urlopen(_post_capture(), timeout=5) as response:
            assert response.status == HTTPStatus.OK
            assert response.headers["Content-Type"] == "image/png"
            assert response.headers["Cache-Control"] == "no-store"
            assert response.headers["X-Screen-Width"] == "1920"
            assert response.headers["X-Screen-Height"] == "1080"
            assert response.read() == expected_png

        server.is_mobile_access_server = True
        with pytest.raises(HTTPError) as denied:
            urlopen(_post_capture(), timeout=5)
        with denied.value as response:
            assert response.code == HTTPStatus.FORBIDDEN
            payload = json.loads(response.read().decode("utf-8"))
            assert payload["errorCode"] == "screen_capture_local_only"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
