"""HTTP routes for the built-in persona."""

from __future__ import annotations

from application.characters.management import CharacterOperation
from frontend_bridge_core.characters import _execute_character_request
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, JsonResponse, Route


def _reset_self_persona_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(request.state, CharacterOperation.RESET_SELF_PERSONA, {})
    )


def _deletion_guard(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_execute_character_request(request.state, CharacterOperation.DELETION_GUARD, request.body))


SELF_PERSONA_ROUTES = (
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/deletion-guard",
        handler=_deletion_guard,
        name="characters.deletion-guard",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/self/reset",
        handler=_reset_self_persona_route,
        body_kind=BodyKind.NONE,
        name="characters.self.reset",
    ),
)


__all__ = ["SELF_PERSONA_ROUTES"]
