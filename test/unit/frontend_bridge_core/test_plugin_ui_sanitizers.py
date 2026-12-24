"""Unit tests for chat-stage plugin UI response sanitizers and inline sections."""

from __future__ import annotations

import json
import threading
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

import application.plugins.catalog as plugin_catalog
from application.runtime.state import BridgeState
from frontend_bridge_core import plugin_ui_extensions
from frontend_bridge_core.routes.api import BRIDGE_AUTH_HEADER, FrontendBridgeHandler
from frontend_bridge_core.routes.plugin_routes import PLUGIN_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.exception import AppError
from sdk.types import FrontendChatUIContribution, FrontendSectionContribution


def _state(auth_token: str = "master-secret") -> BridgeState:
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
    body: dict | None = None,
    query: dict | None = None,
):
    matched = router.match(method, path)
    assert matched is not None
    req = ApiRequest(
        state=state,
        method=method,
        path=path,
        query=query or {},
        params=matched.params,
        body=body or {},
    )
    return matched.route.handler(req)


def test_chat_stage_input_insert_text_and_inline_sections(monkeypatch: pytest.MonkeyPatch) -> None:
    captured_contexts: list[tuple[str, str, dict]] = []
    saved_flags: list[tuple[str, bool]] = []

    roll_action = FrontendChatUIContribution(
        plugin_id="trpg.plugin",
        plugin_version="1.0.0",
        contribution_id="quick-roll",
        slot="chat-input-actions",
        title="Roll 1d100",
        icon="sparkles",
        action=lambda ctx: (
            captured_contexts.append((ctx.slot, ctx.locale, dict(ctx.extra))),
            {
                "kind": "success",
                "insertText": "/roll\x00 1d100\n",
                "i18nInsertText": {"zh_CN": "/检定 1d100\n", "en": "/roll 1d100\n"},
                "insertMode": "replace",
            },
        )[-1],
    )
    toolbar_insert_attempt = FrontendChatUIContribution(
        plugin_id="trpg.plugin",
        plugin_version="1.0.0",
        contribution_id="bad-insert",
        slot="chat-dialog-actions",
        title="Bad Insert",
        action=lambda ctx: {"kind": "success", "insertText": "disallowed"},
    )
    invalid_mode_action = FrontendChatUIContribution(
        plugin_id="trpg.plugin",
        plugin_version="1.0.0",
        contribution_id="bad-mode",
        slot="chat-input-actions",
        title="Bad Mode",
        action=lambda ctx: {"kind": "success", "insertText": "/ok", "insertMode": "middle"},
    )
    turn_section = FrontendSectionContribution(
        plugin_id="trpg.plugin",
        plugin_version="1.0.0",
        section_id="turn-rules",
        page="chat-turn-settings",
        slot="body",
        title="TRPG Rules",
        renderer="schema",
        schema=[{"id": "g", "title": "G", "fields": [{"key": "strict", "label": "Strict", "type": "boolean"}]}],
        load_values=lambda ctx: {"strict": bool(saved_flags[-1][1]) if saved_flags else False, "sid": ctx.entity_id},
        save_values=lambda vals, ctx: (
            saved_flags.append((ctx.entity_id, bool(vals.get("strict")))),
            {"kind": "success", "message": "Saved turn setting", "refresh": ["sections", "chat"]},
        )[-1],
    )

    monkeypatch.setattr(
        plugin_ui_extensions,
        "frontend_chat_ui_contributions",
        lambda: [roll_action, toolbar_insert_attempt, invalid_mode_action],
    )
    monkeypatch.setattr(plugin_ui_extensions, "frontend_section_contributions", lambda: [turn_section])

    state = _state("secret")
    router = Router(PLUGIN_ROUTES)

    run_res = _dispatch(
        router,
        state,
        "POST",
        "/api/plugins/trpg.plugin/chat-ui/quick-roll/run",
        body={
            "context": {
                "entityId": "sess-9",
                "entityType": "chat-session",
                "locale": "zh_CN",
                "page": "chat-stage",
                "extra": {"behaviorId": "trpg", "inputDraft": "hello"},
            }
        },
    )
    assert run_res.status == HTTPStatus.OK
    assert run_res.data["insertText"] == "/roll 1d100\n"
    assert run_res.data["i18nInsertText"] == {"zh_CN": "/检定 1d100\n", "en": "/roll 1d100\n"}
    assert run_res.data["insertMode"] == "replace"
    assert captured_contexts == [("chat-input-actions", "zh_CN", {"behaviorId": "trpg", "inputDraft": "hello"})]

    with pytest.raises(AppError) as bad_insert_err:
        _dispatch(
            router,
            state,
            "POST",
            "/api/plugins/trpg.plugin/chat-ui/bad-insert/run",
            body={"context": {"page": "chat-stage"}},
        )
    assert bad_insert_err.value.error_code == "plugin_slot_invalid_insert_text"
    assert bad_insert_err.value.http_status == 400

    with pytest.raises(AppError) as bad_mode_err:
        _dispatch(
            router,
            state,
            "POST",
            "/api/plugins/trpg.plugin/chat-ui/bad-mode/run",
            body={"context": {"page": "chat-stage"}},
        )
    assert bad_mode_err.value.error_code == "plugin_slot_invalid_insert_text"
    assert bad_mode_err.value.http_status == 400

    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        req = Request(
            f"http://127.0.0.1:{server.server_address[1]}/api/plugins/trpg.plugin/chat-ui/bad-mode/run",
            data=json.dumps({"context": {"page": "chat-stage"}}).encode("utf-8"),
            headers={BRIDGE_AUTH_HEADER: "secret", "Content-Type": "application/json"},
            method="POST",
        )
        with pytest.raises(HTTPError) as http_err:
            urlopen(req, timeout=5)
        assert http_err.value.code == HTTPStatus.BAD_REQUEST
        payload = json.loads(http_err.value.read().decode("utf-8"))
        assert payload["errorCode"] == "plugin_slot_invalid_insert_text"
    finally:
        server.shutdown()
        server.server_close()

    listed = _dispatch(
        router,
        state,
        "GET",
        "/api/plugins/sections",
        query={"page": ["chat-turn-settings"], "entityType": ["chat-session"], "entityId": ["sess-9"], "locale": ["en"]},
    )
    assert listed.status == HTTPStatus.OK
    assert len(listed.data["sections"]) == 1
    assert listed.data["sections"][0]["values"] == {"strict": False, "sid": "sess-9"}

    saved = _dispatch(
        router,
        state,
        "POST",
        "/api/plugins/trpg.plugin/sections/chat-turn-settings/turn-rules/values",
        body={
            "values": {"strict": True},
            "context": {"entityType": "chat-session", "entityId": "sess-9", "locale": "en", "page": "chat-turn-settings"},
        },
    )
    assert saved.status == HTTPStatus.OK
    assert saved_flags == [("sess-9", True)]
    assert saved.data["refresh"] == ["sections", "chat"]


def test_plugin_catalog_and_manifest_api_project_all_chat_action_slots(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import plugin_system.host as plugin_host

    contributions = [
        FrontendChatUIContribution(
            plugin_id="input.only",
            plugin_version="1.0.0",
            contribution_id="quick-input",
            slot="chat-input-actions",
            title="Quick Input",
        ),
        FrontendChatUIContribution(
            plugin_id="history.only",
            plugin_version="1.0.0",
            contribution_id="quick-history",
            slot="chat-history-actions",
            title="Quick History",
        ),
    ]
    plugins = [
        SimpleNamespace(
            plugin_author="A",
            plugin_description="Input slot plugin",
            plugin_id="input.only",
            plugin_name="Input Only",
            plugin_version="1.0.0",
        ),
        SimpleNamespace(
            plugin_author="B",
            plugin_description="History slot plugin",
            plugin_id="history.only",
            plugin_name="History Only",
            plugin_version="1.0.0",
        ),
    ]
    monkeypatch.setattr(plugin_host, "get_plugin_manager", lambda: SimpleNamespace(plugins=plugins))
    monkeypatch.setattr(plugin_host, "read_plugin_manifest_items", lambda: [])
    monkeypatch.setattr(plugin_host, "infer_plugin_package_directory", lambda _entry: None)
    monkeypatch.setattr(plugin_host, "collect_frontend_config_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_frontend_page_contributions", lambda: [])
    monkeypatch.setattr(plugin_host, "collect_frontend_chat_ui_contributions", lambda: contributions)
    monkeypatch.setattr(plugin_catalog, "_apply_registry_author_fallback", lambda rows: rows)

    rows = plugin_catalog._plugin_rows()
    slots_by_id = {row["id"]: row["slots"] for row in rows}
    assert slots_by_id["input.only"] == ["chat-input-actions"]
    assert slots_by_id["history.only"] == ["chat-history-actions"]

    res = _dispatch(Router(PLUGIN_ROUTES), _state("secret"), "GET", "/api/plugins")
    assert res.status == HTTPStatus.OK
    api_slots = {row["id"]: row["slots"] for row in res.data}
    assert api_slots["input.only"] == ["chat-input-actions"]
    assert api_slots["history.only"] == ["chat-history-actions"]
