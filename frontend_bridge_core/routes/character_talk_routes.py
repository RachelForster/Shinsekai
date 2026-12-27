"""HTTP routes of the small window: talk to a character, and the jobs it handed over."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr, ValidationError

from application.characters.talk_to_character import SCOPE, character_talk
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, JsonResponse, Route
from sdk.exception import AppError


class _Say(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: StrictStr = Field(min_length=1, max_length=200)
    text: StrictStr = Field(min_length=1, max_length=64000)  # a described screenshot may be long
    typed: StrictStr = Field(max_length=64000)  # the part of it that the user wrote themself
    fresh: StrictBool = False


def _say(request: ApiRequest) -> JsonResponse:
    try:
        body = _Say.model_validate(request.body)
    except ValidationError as exc:
        raise AppError("chat_message_empty", fallback_message="Invalid message.", http_status=400) from exc
    reply = character_talk(request.state).say(body.name, body.text, typed=body.typed, fresh=body.fresh)
    return JsonResponse({"reply": reply})


def _result(request: ApiRequest) -> JsonResponse:
    task_id = str(request.body.get("taskId") or "")
    return JsonResponse({"reply": character_talk(request.state).tell_result(task_id)})


def _leave(request: ApiRequest) -> JsonResponse:
    character_talk(request.state).leave()
    return JsonResponse({"ok": True})


def _tasks(request: ApiRequest) -> JsonResponse:
    """The same shape as the chat stage's task cards read."""
    tasks = character_talk(request.state).tasks()
    return JsonResponse({"scope": SCOPE.to_wire(), "tasks": [task.to_wire() for task in tasks], "replay": False})


CHARACTER_TALK_ROUTES = tuple(
    Route(
        methods=frozenset({method}),
        pattern="/api/agent/character-talk" + path,
        handler=handler,
        body_kind=BodyKind.NONE if method == "GET" else BodyKind.JSON,
        name="agent.character_talk." + name,
    )
    for method, path, handler, name in (
        ("POST", "", _say, "say"),
        ("POST", "/result", _result, "result"),
        ("POST", "/leave", _leave, "leave"),
        ("GET", "/tasks", _tasks, "tasks"),
    )
)
