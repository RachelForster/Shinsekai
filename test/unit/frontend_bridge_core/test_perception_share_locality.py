"""Only the desktop app's own page may say a screen share shows this computer's desktop."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from frontend_bridge_core.routes import chat_routes, perception_routes
from frontend_bridge_core.routes.router import ApiRequest


class _ChatStream:
    def __init__(self) -> None:
        self.commands: list[dict[str, Any]] = []

    def send_command(self, _session_id: str, command: dict[str, Any]) -> bool:
        self.commands.append(command)
        return True

    def get_snapshot(self, _session_id: str) -> dict[str, Any]:
        return {}


def _state() -> SimpleNamespace:
    return SimpleNamespace(chat_session={"sessionId": "s1"}, chat_stream=_ChatStream())


def _request(state: Any, body: dict[str, Any], **kwargs: Any) -> ApiRequest:
    return ApiRequest(state=state, method="POST", path="/", query={}, params={}, body=body, **kwargs)


_SHARE = {"screenShareActive": True, "source": "screen_share", "shareSurface": "window", "localDesktop": True}


@pytest.mark.parametrize(
    ("local", "plugin", "expected"),
    [(True, None, True), (False, None, False), (True, "some.plugin", False)],
    ids=["desktop-page", "remote-page", "plugin-token"],
)
def test_ingest_route_overwrites_the_locality_claim(local: bool, plugin: str | None, expected: bool) -> None:
    state = _state()
    perception_routes._perception_ingest(
        _request(state, dict(_SHARE), is_local_desktop=local, auth_plugin_id=plugin)
    )
    assert state.chat_stream.commands[-1]["payload"]["localDesktop"] is expected


def test_plugin_pushes_and_raw_chat_commands_are_never_local(monkeypatch: pytest.MonkeyPatch) -> None:
    state = _state()
    perception_routes.forward_plugin_perception_from_bridge(state, dict(_SHARE))
    assert state.chat_stream.commands[-1]["payload"]["localDesktop"] is False

    forwarded: list[dict[str, Any]] = []
    monkeypatch.setattr(chat_routes, "_handle_chat_command", lambda _state, body: forwarded.append(body) or {})
    chat_routes._command(_request(state, {"type": "perception-ingest", "payload": dict(_SHARE)}))
    chat_routes._command(_request(state, {"type": "send-message", "payload": {"localDesktop": True}}))
    assert forwarded[0]["payload"]["localDesktop"] is False
    assert forwarded[1]["payload"] == {"localDesktop": True}
