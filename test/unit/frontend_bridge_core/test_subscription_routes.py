"""Plans and quotas over HTTP: known programs only, and nothing that waits for them."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from frontend_bridge_core.routes import subscription_routes
from frontend_bridge_core.routes.router import ApiRequest, Router


@pytest.fixture
def board(monkeypatch: pytest.MonkeyPatch) -> list[tuple]:
    calls: list[tuple] = []

    def answer(*call: object) -> dict:
        calls.append(call)
        return {"subscriptions": []}

    stand_in = SimpleNamespace(
        kinds=("claude", "dsh"),
        read=lambda refresh=None: answer("read", refresh),
        sign_in=lambda kind: answer("in", kind),
        sign_out=lambda kind: answer("out", kind),
    )
    monkeypatch.setattr(subscription_routes, "subscription_board", lambda: stand_in)
    return calls


def send(method: str, path: str, body: dict | None = None):
    path = f"/api/agent/subscriptions{path}"
    route = Router(subscription_routes.SUBSCRIPTION_ROUTES).match(method, path)
    assert route is not None
    request = ApiRequest(state=SimpleNamespace(), method=method, path=path, query={}, params={}, body=body or {})
    return getattr(route, "route", route).handler(request)


def test_every_path_reaches_the_board(board: list[tuple]) -> None:
    send("GET", "")
    send("POST", "/refresh")
    send("POST", "/refresh", {"kind": "dsh"})
    send("POST", "/sign-in", {"kind": "claude"})
    send("POST", "/sign-out", {"kind": "dsh"})
    assert board == [("read", None), ("read", "all"), ("read", "dsh"), ("in", "claude"), ("out", "dsh")]


@pytest.mark.parametrize("path", ["/refresh", "/sign-in", "/sign-out"])
@pytest.mark.parametrize("kind", ["calc.exe", None, 3, ["claude"]])
def test_only_known_programs(path: str, kind: object, board: list[tuple]) -> None:
    with pytest.raises(ValueError):
        send("POST", path, {"kind": kind})
    assert board == []
