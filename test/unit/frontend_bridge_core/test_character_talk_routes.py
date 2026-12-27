"""HTTP contract of the small window."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from frontend_bridge_core.plugin_auth import is_sensitive_master_only_read
from frontend_bridge_core.routes import character_talk_routes
from frontend_bridge_core.routes.character_talk_routes import CHARACTER_TALK_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.exception import AppError

_BASE = "/api/agent/character-talk"


def _send(method, path="", body=None):
    route = Router(list(CHARACTER_TALK_ROUTES)).match(method, _BASE + path).route
    request = ApiRequest(
        state=SimpleNamespace(), method=method, path=_BASE + path, query={}, params={}, body=body or {}
    )
    return route.handler(request).data


@pytest.fixture
def talk(monkeypatch: pytest.MonkeyPatch):
    said = []
    window = SimpleNamespace(
        said=said,
        say=lambda name, text, *, typed, fresh: said.append((name, text, typed, fresh)) or "好。",
        tell_result=lambda task_id: f"{task_id} 做完了。",
        leave=lambda: said.append("left"),
        tasks=lambda: [SimpleNamespace(to_wire=lambda: {"taskId": "at_1"})],
    )
    monkeypatch.setattr(character_talk_routes, "character_talk", lambda _state: window)
    return window


def test_lines_results_and_jobs(talk) -> None:
    assert _send("POST", body={"name": "Mika", "text": " 你好 ", "typed": " 你好 ", "fresh": True}) == {"reply": "好。"}
    assert _send("POST", body={"name": "Mika", "text": "一张图", "typed": ""}) == {"reply": "好。"}
    assert talk.said == [("Mika", "你好", "你好", True), ("Mika", "一张图", "", False)]
    assert _send("POST", "/result", {"taskId": "at_1"}) == {"reply": "at_1 做完了。"}
    assert _send("GET", "/tasks") == {
        "scope": {"conversationId": "quick-talk", "branchId": "main"},
        "tasks": [{"taskId": "at_1"}],
        "replay": False,
    }
    assert _send("POST", "/leave") == {"ok": True}
    assert talk.said[-1] == "left"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": "", "text": "你好", "typed": "你好"},
        {"name": "Mika", "text": "  ", "typed": ""},
        {"name": "Mika", "text": "你好"},  # whose words these are has to be said
        {"name": "Mika", "text": "你好", "typed": "你好", "model": "x"},
    ],
)
def test_a_malformed_line_never_reaches_the_model(talk, body) -> None:
    with pytest.raises(AppError) as caught:
        _send("POST", body=body)
    assert caught.value.error_code == "chat_message_empty" and talk.said == []


def test_only_the_app_itself_may_read_the_jobs() -> None:
    assert is_sensitive_master_only_read(_BASE + "/tasks")
