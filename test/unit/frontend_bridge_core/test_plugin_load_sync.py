"""Unit tests for cold-start plugin UI route waiting and non-blocking status probes."""

from __future__ import annotations

import threading
import time
from http import HTTPStatus

import pytest

from application.runtime import state as runtime_state
from application.runtime.state import (
    BridgeState,
    mark_plugin_load_scheduled,
    set_plugin_load_status,
)
from frontend_bridge_core import plugin_ui, plugin_ui_extensions
from frontend_bridge_core.routes import plugin_routes
from frontend_bridge_core.routes.plugin_routes import PLUGIN_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.types import (
    FrontendChatUIContribution,
    FrontendPageContribution,
    FrontendSectionContribution,
)


def _state(auth_token: str = "secret") -> BridgeState:
    return BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=None,
        template_generator=None,
        auth_token=auth_token,
        chat_session={},
    )


def _dispatch(
    router: Router,
    state: BridgeState,
    method: str,
    path: str,
    query: dict[str, list[str]] | None = None,
):
    matched = router.match(method, path)
    assert matched is not None
    req = ApiRequest(
        state=state,
        method=method,
        path=path,
        query=query or {},
        params=matched.params,
        body={},
    )
    return matched.route.handler(req)


def test_plugin_ui_extension_routes_wait_for_scheduled_plugin_load(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pages: list[FrontendPageContribution] = []
    sections: list[FrontendSectionContribution] = []
    chat_actions: list[FrontendChatUIContribution] = []
    behaviors: list[dict[str, object]] = []

    monkeypatch.setattr(plugin_ui_extensions, "frontend_page_contributions", lambda: list(pages))
    monkeypatch.setattr(plugin_ui_extensions, "frontend_section_contributions", lambda: list(sections))
    monkeypatch.setattr(
        plugin_ui_extensions, "frontend_chat_ui_contributions", lambda: list(chat_actions)
    )
    monkeypatch.setattr(
        plugin_ui,
        "_frontend_chat_ui_contributions",
        lambda: list(chat_actions),
    )
    monkeypatch.setattr(
        plugin_routes,
        "_plugin_ui_detail",
        lambda plugin_id: {
            "pages": [{"id": "lobby", "pluginId": plugin_id, "title": "Lobby"}]
            if pages
            else [],
            "plugin": {"id": plugin_id, "title": "Werewolf"},
        },
    )
    monkeypatch.setattr(
        plugin_routes,
        "list_session_behavior_contributions",
        lambda: list(behaviors),
    )

    state = _state()
    mark_plugin_load_scheduled(state)

    wait_lock = threading.Lock()
    wait_count = 0
    all_waiting = threading.Event()
    orig_wait = state.plugin_load_done.wait

    def tracked_wait(timeout=None):
        nonlocal wait_count
        with wait_lock:
            wait_count += 1
            if wait_count == 5:
                all_waiting.set()
        return orig_wait(timeout=timeout)

    monkeypatch.setattr(state.plugin_load_done, "wait", tracked_wait)

    router = Router(list(PLUGIN_ROUTES))
    responses: dict[str, object] = {}
    errors: list[BaseException] = []

    requests = (
        ("sidebar", "/api/plugins/sidebar-pages", None),
        ("chat_ui", "/api/plugins/chat-ui-contributions", None),
        ("sections", "/api/plugins/sections", {"page": ["templates"], "locale": ["en"]}),
        ("behaviors", "/api/plugins/session-behaviors", None),
        ("plugin_ui", "/api/plugins/werewolf.plugin/ui", None),
    )

    def run_request(key: str, path: str, query: dict[str, list[str]] | None) -> None:
        try:
            responses[key] = _dispatch(router, state, "GET", path, query=query)
        except BaseException as exc:  # pragma: no cover - surfaced below
            errors.append(exc)

    threads = [
        threading.Thread(target=run_request, args=(key, path, query))
        for key, path, query in requests
    ]
    for thread in threads:
        thread.start()

    assert all_waiting.wait(timeout=2.0)

    # /api/plugins/status must remain non-blocking while plugin loading is pending.
    status_idle = _dispatch(router, state, "GET", "/api/plugins/status")
    assert status_idle.status == HTTPStatus.OK
    assert status_idle.data["status"] == "idle"

    set_plugin_load_status(state, "loading")
    status_loading = _dispatch(router, state, "GET", "/api/plugins/status")
    assert status_loading.status == HTTPStatus.OK
    assert status_loading.data["status"] == "loading"

    pages.append(
        FrontendPageContribution(
            plugin_id="werewolf.plugin",
            plugin_version="1.0.0",
            page_id="lobby",
            title="Werewolf Lobby",
            entry="ui/index.html",
            nav_label="Lobby",
            show_in_sidebar=True,
        )
    )
    sections.append(
        FrontendSectionContribution(
            plugin_id="werewolf.plugin",
            plugin_version="1.0.0",
            section_id="rules",
            page="template",
            slot="sidebar",
            title="Werewolf Rules",
            renderer="schema",
            schema=[{"id": "g", "title": "G", "fields": []}],
            load_values=lambda _ctx: {},
        )
    )
    chat_actions.append(
        FrontendChatUIContribution(
            plugin_id="werewolf.plugin",
            plugin_version="1.0.0",
            contribution_id="quick-setup",
            slot="template-header-actions",
            title="Quick Setup",
        )
    )
    behaviors.append(
        {
            "behaviorId": "werewolf",
            "defaultConfig": {},
            "description": "Werewolf",
            "name": "Werewolf",
            "pluginId": "werewolf.plugin",
        }
    )

    set_plugin_load_status(state, "ready")
    for thread in threads:
        thread.join(timeout=2.0)

    assert not errors
    assert [row["pageId"] for row in responses["sidebar"].data["pages"]] == ["lobby"]
    assert [row["id"] for row in responses["chat_ui"].data] == ["quick-setup"]
    assert [row["id"] for row in responses["sections"].data["sections"]] == ["rules"]
    assert [row["behaviorId"] for row in responses["behaviors"].data["behaviors"]] == ["werewolf"]
    assert [row["id"] for row in responses["plugin_ui"].data["pages"]] == ["lobby"]


def test_sidebar_pages_returns_empty_promptly_when_plugin_load_wait_times_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(runtime_state, "DEFAULT_PLUGIN_LOAD_WAIT_TIMEOUT_SEC", 0.02)
    monkeypatch.setattr(plugin_ui_extensions, "frontend_page_contributions", lambda: [])

    state = _state()
    set_plugin_load_status(state, "loading")
    router = Router(list(PLUGIN_ROUTES))

    started_at = time.monotonic()
    response = _dispatch(router, state, "GET", "/api/plugins/sidebar-pages")
    elapsed = time.monotonic() - started_at

    assert response.status == HTTPStatus.OK
    assert response.data == {"pages": []}
    assert elapsed < 0.5
