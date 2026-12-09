from __future__ import annotations

import io
from pathlib import Path
from types import SimpleNamespace

from application.plugins import catalog
from frontend_bridge_core import plugin_ui, plugin_ui_extensions
from frontend_bridge_core.routes.file_transport import dispatch_file_request


class _FakeTransportHandler:
    def __init__(self) -> None:
        self.headers: dict[str, str] = {}
        self.status_code: int | None = None
        self.sent_headers: list[tuple[str, str]] = []
        self.wfile = io.BytesIO()

    def send_response(self, code: int) -> None:
        self.status_code = int(code)

    def send_header(self, key: str, value: str) -> None:
        self.sent_headers.append((key, value))

    def _send_cors(self) -> None:
        return None

    def _parse_byte_range(self, _header: str | None, _file_size: int):
        return None

    def end_headers(self) -> None:
        return None

    def header_map(self) -> dict[str, str]:
        return {k.lower(): v for k, v in self.sent_headers}


def test_local_plugin_rows_and_ui_detail_never_call_registry_fallback(monkeypatch) -> None:
    import plugin_system.host as plugin_host

    def _fail_registry(*_args, **_kwargs):
        raise AssertionError("remote registry must not be called on local plugin paths")

    class _DemoPlugin:
        plugin_author = ""
        plugin_description = "Demo description"
        plugin_id = "demo"
        plugin_name = "Demo Plugin"
        plugin_version = "0.1.0"

    entry = f"{_DemoPlugin.__module__}:{_DemoPlugin.__qualname__}"
    manager = SimpleNamespace(plugins=[_DemoPlugin()])

    monkeypatch.setattr(plugin_host, "get_plugin_manager", lambda: manager)
    monkeypatch.setattr(plugin_host, "read_plugin_manifest_items", lambda: [{"enabled": True, "entry": entry}])
    monkeypatch.setattr(plugin_host, "infer_plugin_package_directory", lambda _entry: None)
    monkeypatch.setattr(plugin_host, "collect_settings_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_tools_tab_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_chat_ui_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_frontend_config_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_frontend_page_contributions", lambda: [])
    monkeypatch.setattr("plugin_system.registry.download.load_plugin_install_metadata", lambda _entry: {})
    monkeypatch.setattr(catalog, "_apply_registry_author_fallback", _fail_registry)
    monkeypatch.setattr("plugin_system.registry.catalog.fetch_registry_plugins", _fail_registry)
    monkeypatch.setattr(plugin_ui, "_frontend_page_contributions_for", lambda _id: [])
    monkeypatch.setattr(plugin_ui, "_frontend_config_contributions_for", lambda _id: [])

    local_rows = catalog._local_plugin_rows({"loaded": [], "failed": []})
    assert len(local_rows) == 1
    assert local_rows[0]["id"] == "demo"
    assert local_rows[0]["author"] == ""

    detail = plugin_ui._plugin_ui_detail("demo")
    assert detail["plugin"]["id"] == "demo"


def test_plugin_rows_still_uses_registry_author_fallback(monkeypatch) -> None:
    captured: list[list[dict[str, object]]] = []
    monkeypatch.setattr(
        catalog,
        "_local_plugin_rows",
        lambda _load=None: [{"id": "demo-plugin", "author": ""}],
    )

    def _fake_fallback(rows: list[dict[str, object]]) -> list[dict[str, object]]:
        captured.append(rows)
        return [{**rows[0], "author": "Remote Author"}]

    monkeypatch.setattr(catalog, "_apply_registry_author_fallback", _fake_fallback)

    rows = catalog._plugin_rows()
    assert len(captured) == 1
    assert rows == [{"id": "demo-plugin", "author": "Remote Author"}]


def test_resolve_frontend_file_and_theme_flag_bypass_plugin_ui_detail(monkeypatch, tmp_path: Path) -> None:
    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    html_file = dist_dir / "index.html"
    asset_file = dist_dir / "assets" / "app-Ab12_cD3.js"
    html_file.write_text("<html><body>hello</body></html>", encoding="utf-8")
    asset_file.write_text("console.log('ok');", encoding="utf-8")

    monkeypatch.setattr(
        plugin_ui,
        "_frontend_page_contribution",
        lambda plugin_id, page_id: (
            SimpleNamespace(entry=str(html_file), inject_host_theme=False)
            if (plugin_id, page_id) == ("doki_chat", "doki-chat")
            else None
        ),
    )
    monkeypatch.setattr(
        plugin_ui_extensions,
        "_frontend_page_contribution",
        lambda plugin_id, page_id: (
            SimpleNamespace(entry=str(html_file), inject_host_theme=False)
            if (plugin_id, page_id) == ("doki_chat", "doki-chat")
            else None
        ),
    )

    def _fail_detail(*_args, **_kwargs):
        raise AssertionError("_plugin_ui_detail must not run when plugin_id resolves directly")

    monkeypatch.setattr(plugin_ui, "_plugin_ui_detail", _fail_detail)

    assert plugin_ui._resolve_plugin_frontend_file("doki_chat", "doki-chat", "index.html") == html_file
    assert (
        plugin_ui._resolve_plugin_frontend_file("doki_chat", "doki-chat", "assets/app-Ab12_cD3.js")
        == asset_file
    )
    assert plugin_ui_extensions._should_inject_host_theme("doki_chat", "doki-chat") is False


def test_plugin_asset_cache_control_and_dispatch_headers(monkeypatch, tmp_path: Path) -> None:
    assert plugin_ui._plugin_asset_cache_control("") == "no-cache"
    assert plugin_ui._plugin_asset_cache_control("index.html") == "no-cache"
    assert plugin_ui._plugin_asset_cache_control("assets/logo.png") == "no-cache"
    assert (
        plugin_ui._plugin_asset_cache_control("assets/index-B7y_9c3k.js")
        == "private, max-age=31536000, immutable"
    )
    assert (
        plugin_ui._plugin_asset_cache_control("web-assets/style-0f12aB.css")
        == "private, max-age=31536000, immutable"
    )

    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    html_file = dist_dir / "index.html"
    asset_file = dist_dir / "assets" / "index-B7y_9c3k.js"
    html_file.write_text("<html><head></head><body>ok</body></html>", encoding="utf-8")
    asset_file.write_text("console.log('cached');", encoding="utf-8")

    monkeypatch.setattr(
        plugin_ui,
        "_frontend_page_contribution",
        lambda plugin_id, page_id: (
            SimpleNamespace(entry=str(html_file), inject_host_theme=True)
            if (plugin_id, page_id) == ("doki_chat", "doki-chat")
            else None
        ),
    )

    html_handler = _FakeTransportHandler()
    assert dispatch_file_request(
        html_handler,
        "/api/plugins/doki_chat/frontend/doki-chat/index.html",
        "",
        send_body=True,
    )
    assert html_handler.header_map().get("cache-control") == "no-cache"

    asset_handler = _FakeTransportHandler()
    assert dispatch_file_request(
        asset_handler,
        "/api/plugins/doki_chat/frontend/doki-chat/assets/index-B7y_9c3k.js",
        "",
        send_body=True,
    )
    assert asset_handler.header_map().get("cache-control") == "private, max-age=31536000, immutable"
