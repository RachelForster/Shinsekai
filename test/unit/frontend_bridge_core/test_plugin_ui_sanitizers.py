"""Unit tests for chat-stage plugin UI response sanitizers and inline sections."""

from __future__ import annotations

from http import HTTPStatus

import pytest

from application.runtime.state import BridgeState
from frontend_bridge_core import plugin_ui_extensions
from frontend_bridge_core.routes.plugin_routes import PLUGIN_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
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

    with pytest.raises(ValueError, match="Invalid plugin input insertText"):
        _dispatch(
            router,
            state,
            "POST",
            "/api/plugins/trpg.plugin/chat-ui/bad-insert/run",
            body={"context": {"page": "chat-stage"}},
        )

    with pytest.raises(ValueError, match="Invalid plugin input insertText"):
        _dispatch(
            router,
            state,
            "POST",
            "/api/plugins/trpg.plugin/chat-ui/bad-mode/run",
            body={"context": {"page": "chat-stage"}},
        )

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
