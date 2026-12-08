from __future__ import annotations

import base64
import json
from pathlib import Path
import threading
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from application.runtime.state import BridgeState
from application.runtime.stores import AppStoresConfigBackend, build_app_stores
from config.config_manager import ConfigManager
from frontend_bridge_core.plugin_auth import is_plugin_route_allowed, issue_plugin_token
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.remote_routes import _get_remote_config
from frontend_bridge_core.routes.router import ApiRequest
from sdk.exception import AppError


def _http(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: dict | None = None,
):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req_headers = dict(headers or {})
    if data is not None:
        req_headers.setdefault("Content-Type", "application/json")
    return urlopen(Request(url, data=data, headers=req_headers, method=method), timeout=5)


def test_remote_routes_require_master_token_and_block_plugin_tokens(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    master = "master-remote-secret"
    plugin_token = issue_plugin_token(master, "com.example.untrusted")

    for method, path in (
        ("GET", "/api/remote/config"),
        ("PUT", "/api/remote/config"),
        ("GET", "/api/remote/devices"),
        ("POST", "/api/remote/devices/register"),
        ("POST", "/api/remote/devices/peer-12345678/revoke"),
        ("DELETE", "/api/remote/devices/peer-12345678"),
        ("POST", "/api/remote/pairing/qr"),
    ):
        assert not is_plugin_route_allowed(method, path, "com.example.untrusted")

    stores = build_app_stores(tmp_path, bind_globals=False)
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=None,
        template_generator=None,
        stores=stores,
        auth_token=master,
        chat_stream=SimpleNamespace(bridge_port=8787),
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    try:
        # Plugin token must be rejected with 403 Forbidden.
        with pytest.raises(HTTPError) as exc_info:
            _http(
                f"{base}/api/remote/config",
                headers={"X-Shinsekai-Bridge-Token": plugin_token},
            )
        assert exc_info.value.code == HTTPStatus.FORBIDDEN

        master_headers = {"X-Shinsekai-Bridge-Token": master}

        # Read & update remote config.
        with _http(f"{base}/api/remote/config", headers=master_headers) as resp:
            assert resp.status == HTTPStatus.OK
            cfg = json.loads(resp.read().decode("utf-8"))
            assert cfg["enabled"] is False
            assert cfg["defaultRelayUrl"] == "https://www.dreemurr.com.cn/shinsekai/service/"
            assert cfg["defaultRelayQuicPort"] == 7842

        with _http(
            f"{base}/api/remote/config",
            method="PUT",
            headers=master_headers,
            body={"enabled": True, "deviceName": "Home PC"},
        ) as resp:
            assert resp.status == HTTPStatus.OK
            updated = json.loads(resp.read().decode("utf-8"))
            assert updated["enabled"] is True
            assert updated["deviceName"] == "Home PC"

        # Register, list, touch, revoke, delete device.
        with _http(
            f"{base}/api/remote/devices/register",
            method="POST",
            headers=master_headers,
            body={"endpointId": "mobile_peer_0001", "deviceName": "iPhone 16"},
        ) as resp:
            assert resp.status == HTTPStatus.OK
            reg = json.loads(resp.read().decode("utf-8"))
            assert reg["device"]["endpointId"] == "mobile_peer_0001"

        with _http(f"{base}/api/remote/devices", headers=master_headers) as resp:
            devices = json.loads(resp.read().decode("utf-8"))
            assert devices["activeEndpointIds"] == ["mobile_peer_0001"]
            assert len(devices["devices"]) == 1

        with _http(
            f"{base}/api/remote/devices/mobile_peer_0001/seen",
            method="POST",
            headers=master_headers,
        ) as resp:
            assert json.loads(resp.read().decode("utf-8")) == {"updated": True}

        with _http(
            f"{base}/api/remote/devices/mobile_peer_0001/revoke",
            method="POST",
            headers=master_headers,
        ) as resp:
            revoked = json.loads(resp.read().decode("utf-8"))
            assert revoked["device"]["revoked"] is True

        with _http(
            f"{base}/api/remote/devices/mobile_peer_0001",
            method="DELETE",
            headers=master_headers,
        ) as resp:
            assert json.loads(resp.read().decode("utf-8")) == {"deleted": True}

        # Render pairing QR code.
        monkeypatch.setattr(
            "frontend_bridge_core.routes.remote_routes.generate_qr_data_url",
            lambda uri: f"data:image/png;base64,{base64.b64encode(uri.encode()).decode()}",
        )
        pair_uri = (
            "shinsekai://pair?v=1&eid=pc_endpoint_1234"
            "&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F"
            "&code=one_time_code_123&exp=1999999999&name=Home%20PC"
        )
        with _http(
            f"{base}/api/remote/pairing/qr",
            method="POST",
            headers=master_headers,
            body={"uri": pair_uri},
        ) as resp:
            qr = json.loads(resp.read().decode("utf-8"))
            assert qr["uri"] == pair_uri
            assert qr["qrCodeDataUrl"].startswith("data:image/png;base64,")
    finally:
        server.shutdown()
        server.server_close()
        stores.close()


def test_remote_routes_reject_mobile_access_server_and_non_loopback_clients(
    tmp_path: Path,
) -> None:
    master = "master-remote-secret"
    stores = build_app_stores(tmp_path, bind_globals=False)
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=None,
        template_generator=None,
        stores=stores,
        auth_token=master,
        chat_stream=SimpleNamespace(bridge_port=8787),
    )

    mobile_server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    mobile_server.state = state  # type: ignore[attr-defined]
    mobile_server.is_mobile_access_server = True  # type: ignore[attr-defined]
    mobile_thread = threading.Thread(target=mobile_server.serve_forever, daemon=True)
    mobile_thread.start()
    mobile_base = f"http://127.0.0.1:{mobile_server.server_address[1]}"

    class _NonLoopbackHandler(FrontendBridgeHandler):
        def _is_loopback_client(self) -> bool:
            return False

    lan_server = ThreadingHTTPServer(("127.0.0.1", 0), _NonLoopbackHandler)
    lan_server.state = state  # type: ignore[attr-defined]
    lan_thread = threading.Thread(target=lan_server.serve_forever, daemon=True)
    lan_thread.start()
    lan_base = f"http://127.0.0.1:{lan_server.server_address[1]}"

    master_headers = {"X-Shinsekai-Bridge-Token": master}
    pair_uri = (
        "shinsekai://pair?v=1&eid=pc_endpoint_1234"
        "&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F"
        "&code=one_time_code_123&exp=1999999999"
    )
    try:
        for method, path, body in (
            ("GET", "/api/remote/config", None),
            ("PUT", "/api/remote/config", {"enabled": True}),
            ("GET", "/api/remote/devices", None),
            ("POST", "/api/remote/devices/register", {"endpointId": "mobile_peer_0001", "deviceName": "Phone"}),
            ("POST", "/api/remote/devices/mobile_peer_0001/seen", {}),
            ("POST", "/api/remote/devices/mobile_peer_0001/revoke", {}),
            ("DELETE", "/api/remote/devices/mobile_peer_0001", None),
            ("POST", "/api/remote/pairing/qr", {"uri": pair_uri}),
        ):
            with pytest.raises(HTTPError) as exc_info:
                _http(
                    f"{mobile_base}{path}",
                    method=method,
                    headers=master_headers,
                    body=body,
                )
            assert exc_info.value.code == HTTPStatus.FORBIDDEN

        for method, path, body in (
            ("GET", "/api/remote/config", None),
            ("POST", "/api/remote/devices/register", {"endpointId": "mobile_peer_0001", "deviceName": "Phone"}),
        ):
            with pytest.raises(HTTPError) as exc_info:
                _http(
                    f"{lan_base}{path}",
                    method=method,
                    headers=master_headers,
                    body=body,
                )
            assert exc_info.value.code == HTTPStatus.FORBIDDEN

        with pytest.raises(AppError) as app_exc:
            _get_remote_config(
                ApiRequest(
                    state=state,
                    method="GET",
                    path="/api/remote/config",
                    query={},
                    params={},
                    body={},
                    auth_plugin_id=None,
                    is_local_desktop=False,
                )
            )
        assert app_exc.value.error_code == "remote_desktop_only"
        assert app_exc.value.http_status == HTTPStatus.FORBIDDEN
    finally:
        mobile_server.shutdown()
        mobile_server.server_close()
        lan_server.shutdown()
        lan_server.server_close()
        stores.close()


def test_saving_system_config_without_remote_access_preserves_p2p_settings(
    tmp_path: Path,
) -> None:
    master = "master-remote-secret"
    stores = build_app_stores(tmp_path, bind_globals=False)
    cm = object.__new__(ConfigManager)
    cm._backend = AppStoresConfigBackend(stores)
    cm._config = None
    cm.reload()
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=cm,
        template_generator=None,
        stores=stores,
        auth_token=master,
        chat_stream=SimpleNamespace(bridge_port=8787),
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    headers = {"X-Shinsekai-Bridge-Token": master}

    try:
        with _http(
            f"{base}/api/remote/config",
            method="PUT",
            headers=headers,
            body={
                "enabled": True,
                "deviceName": "Studio PC",
                "customRelayEnabled": True,
                "customRelayUrl": "https://relay.example.com/iroh",
                "customRelayQuicPort": 7900,
            },
        ) as resp:
            assert resp.status == HTTPStatus.OK

        # Simulate a system save payload that omits remote_access (or passes None).
        sys_payload = cm.config.system_config.model_dump(mode="json")
        sys_payload.pop("remote_access", None)
        sys_payload["ui_language"] = "en"
        with _http(
            f"{base}/api/config/system",
            method="POST",
            headers=headers,
            body=sys_payload,
        ) as resp:
            assert resp.status == HTTPStatus.OK
            saved_sys = json.loads(resp.read().decode("utf-8"))
            assert saved_sys["ui_language"] == "en"
            assert saved_sys["remote_access"]["enabled"] is True
            assert saved_sys["remote_access"]["device_name"] == "Studio PC"

        sys_payload["remote_access"] = None
        sys_payload["theme_color"] = "#123456"
        with _http(
            f"{base}/api/config/system",
            method="POST",
            headers=headers,
            body=sys_payload,
        ) as resp:
            assert resp.status == HTTPStatus.OK

        with _http(f"{base}/api/remote/config", headers=headers) as resp:
            remote_cfg = json.loads(resp.read().decode("utf-8"))
            assert remote_cfg["enabled"] is True
            assert remote_cfg["deviceName"] == "Studio PC"
            assert remote_cfg["customRelayEnabled"] is True
            assert remote_cfg["customRelayUrl"] == "https://relay.example.com/iroh/"
            assert remote_cfg["customRelayQuicPort"] == 7900
    finally:
        server.shutdown()
        server.server_close()
        stores.close()
