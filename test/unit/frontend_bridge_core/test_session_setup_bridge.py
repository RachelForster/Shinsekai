"""Unit tests for SessionSetupSpec serialization, scoped custom_page URLs, and bridge JS."""

from __future__ import annotations

from http import HTTPStatus
from types import SimpleNamespace

from application.plugins.session_behaviors import list_session_behavior_contributions
from frontend_bridge_core.plugin_auth import BRIDGE_AUTH_QUERY
from frontend_bridge_core.plugin_sdk_assets import render_sdk_host_bridge_js
from frontend_bridge_core.routes.plugin_routes import PLUGIN_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.register import PluginCapabilityRegistry
from sdk.session_behavior import BaseSessionBehavior, SessionBehaviorContribution
from sdk.session_setup import SessionSetupSpec, SetupBlockRef
from sdk.types import FrontendPageContribution


class _DummyBehavior(BaseSessionBehavior):
    behavior_id = "werewolf"


def test_session_behaviors_endpoint_serializes_composed_and_tokenized_custom_page(
    monkeypatch,
) -> None:
    reg = PluginCapabilityRegistry()
    reg.set_settings_ui_plugin_context("demo.werewolf", "1.0.0")
    reg.register_session_behavior(
        SessionBehaviorContribution(
            behavior_id="composed-mode",
            factory=lambda _ctx: _DummyBehavior(),
            name="Composed",
            setup=SessionSetupSpec(
                mode="composed",
                show_template_header=False,
                show_sidebar=False,
                blocks=(
                    SetupBlockRef("behavior-config"),
                    SetupBlockRef("characters", title="Players"),
                    SetupBlockRef("output-format"),
                ),
                defaults={"output_format": "xml_v1"},
            ),
        )
    )
    reg.register_session_behavior(
        SessionBehaviorContribution(
            behavior_id="custom-mode",
            factory=lambda _ctx: _DummyBehavior(),
            name="Custom",
            setup=SessionSetupSpec(
                mode="custom_page",
                page_id="setup-wizard",
                show_launch_footer=False,
                min_height=680,
            ),
        )
    )
    reg.register_session_behavior(
        SessionBehaviorContribution(
            behavior_id="missing-page-mode",
            factory=lambda _ctx: _DummyBehavior(),
            name="Missing",
            setup=SessionSetupSpec(mode="custom_page", page_id="nonexistent"),
        )
    )

    pages = [
        FrontendPageContribution(
            plugin_id="demo.werewolf",
            plugin_version="1.0.0",
            page_id="setup-wizard",
            title="Werewolf Wizard",
            entry="frontend/setup.html",
        )
    ]
    fake_mgr = SimpleNamespace(collect_session_behaviors=lambda: reg.session_behaviors)
    monkeypatch.setattr("application.plugins.session_behaviors.get_plugin_manager", lambda: fake_mgr)
    monkeypatch.setattr("application.plugins.session_behaviors.frontend_page_contributions", lambda: pages)

    raw_rows = list_session_behavior_contributions()
    assert all("/api/" not in str(row) for row in raw_rows)
    by_id = {row["behaviorId"]: row for row in raw_rows}
    assert by_id["composed-mode"]["setup"]["showTemplateHeader"] is False
    assert by_id["composed-mode"]["setup"]["showSidebar"] is False
    assert by_id["custom-mode"]["setup"]["pageRegistered"] is True
    assert by_id["missing-page-mode"]["setup"]["pageRegistered"] is False

    router = Router(PLUGIN_ROUTES)
    matched = router.match("GET", "/api/plugins/session-behaviors")
    assert matched is not None
    state = SimpleNamespace(auth_token="bridge-master-token")
    response = matched.route.handler(
        ApiRequest(
            state=state,
            method="GET",
            path="/api/plugins/session-behaviors",
            query={},
            params=matched.params,
            body={},
        )
    )
    assert response.status == HTTPStatus.OK
    route_by_id = {row["behaviorId"]: row for row in response.data["behaviors"]}
    custom_url = route_by_id["custom-mode"]["setup"]["frontendUrl"]
    assert custom_url.startswith("/api/plugins/demo.werewolf/frontend/setup-wizard/")
    assert f"{BRIDGE_AUTH_QUERY}=shp1." in custom_url
    assert "bridge-master-token" not in custom_url
    assert "frontendUrl" not in route_by_id["missing-page-mode"]["setup"]


def test_host_bridge_js_exposes_shinsekai_setup_api() -> None:
    script = render_sdk_host_bridge_js().decode("utf-8")
    assert "window.ShinsekaiHost.setup" in script
    for method in (
        "getCatalog",
        "onCatalogChange",
        "getDraft",
        "onDraftChange",
        "setDraft",
        "openCharacterPicker",
        "openPresetPicker",
        "launch",
    ):
        assert f"{method}: function" in script
