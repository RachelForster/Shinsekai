"""HTTP bridge routes for the installed assistants' plans and quotas (/api/agent/subscriptions)."""

from __future__ import annotations

from application.agent.query_subscriptions import subscription_board
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, JsonResponse, Route


def _known(kind: object) -> str:
    if kind not in subscription_board().kinds:
        raise ValueError("Unknown assistant")
    return str(kind)


def _read(request: ApiRequest):
    return JsonResponse(subscription_board().read())


def _refresh(request: ApiRequest):
    kind = request.body.get("kind", "all")
    return JsonResponse(subscription_board().read(refresh=kind if kind == "all" else _known(kind)))


def _sign_in(request: ApiRequest):
    return JsonResponse(subscription_board().sign_in(_known(request.body.get("kind"))))


def _sign_out(request: ApiRequest):
    return JsonResponse(subscription_board().sign_out(_known(request.body.get("kind"))))


_PATH = "/api/agent/subscriptions"
SUBSCRIPTION_ROUTES = (
    Route(frozenset({"GET"}), _PATH, _read, BodyKind.NONE, "agent.subscriptions"),
    Route(frozenset({"POST"}), f"{_PATH}/refresh", _refresh, name="agent.subscriptions.refresh"),
    Route(frozenset({"POST"}), f"{_PATH}/sign-in", _sign_in, name="agent.subscriptions.sign_in"),
    Route(frozenset({"POST"}), f"{_PATH}/sign-out", _sign_out, name="agent.subscriptions.sign_out"),
)
