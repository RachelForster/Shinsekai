"""Role-chat delegation transport. The chat's credential, not the body, fixes its scope.

Every route here is authorized by ``X-Shinsekai-Agent-Delegation`` alone (see
``http_auth``); the grant names one conversation branch, and the application
derives the origin, executor and lifetime from it.
"""

from __future__ import annotations

from functools import wraps
from http import HTTPStatus

from pydantic import BaseModel, ConfigDict, Field, StrictStr, ValidationError

from sdk.agent import AgentDelegationRequest, AgentError, AgentRequestError
from frontend_bridge_core.routes.agent_routes import _invalid, _number, _runtime
from frontend_bridge_core.routes.router import ApiRequest, BodyKind, JsonResponse, Route

_MAX_BODY_BYTES = 64 * 1024


class _Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    questionId: StrictStr = Field(min_length=1, max_length=200)
    answer: StrictStr = Field(min_length=1, max_length=4000)


class _Invalidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conversationId: StrictStr = Field(min_length=1, max_length=200)
    branchId: StrictStr = Field(min_length=1, max_length=200)
    reason: StrictStr = Field(default="", max_length=1000)


def _delegated(handler):
    @wraps(handler)
    def invoke(request: ApiRequest):
        grant = request.auth_delegation
        if grant is None:
            raise AgentRequestError(
                AgentError(code="AUTH_REQUIRED", message="Agent delegation credential is required")
            )
        try:
            return handler(request, _runtime(request).delegations, grant)
        except (ValidationError, ValueError, TypeError) as exc:
            raise _invalid() from exc

    return invoke


def _no_body(request: ApiRequest) -> None:
    if request.body:
        raise _invalid()


@_delegated
def _submit(request, delegations, grant):
    receipt = delegations.submit(grant, AgentDelegationRequest.model_validate(request.body))
    return JsonResponse(receipt.to_wire(), HTTPStatus.ACCEPTED)


@_delegated
def _list(request, delegations, grant):
    recent = _number(request, "recent", 10, minimum=0, maximum=50)
    return JsonResponse(delegations.list(grant, recent=recent).to_wire())


@_delegated
def _executors(request, delegations, grant):
    return JsonResponse({"executors": delegations.executor_ids(grant)})


@_delegated
def _task(request, delegations, grant):
    return JsonResponse(delegations.get(grant, request.params["taskId"]).to_wire())


@_delegated
def _cancel(request, delegations, grant):
    _no_body(request)
    return JsonResponse(delegations.cancel(grant, request.params["taskId"]).to_wire())


@_delegated
def _answer(request, delegations, grant):
    body = _Answer.model_validate(request.body)
    task = delegations.answer(grant, request.params["taskId"], body.questionId, body.answer)
    return JsonResponse(task.to_wire())


@_delegated
def _deliveries(request, delegations, grant):
    limit = _number(request, "limit", 100, minimum=1, maximum=100)
    found = delegations.read_deliveries(grant, limit=limit)
    return JsonResponse({"deliveries": [item.to_wire() for item in found]})


@_delegated
def _ack(request, delegations, grant):
    _no_body(request)
    delegations.ack(grant, request.params["deliveryId"])
    return JsonResponse({"acknowledged": True})


@_delegated
def _invalidate(request, delegations, grant):
    body = _Invalidate.model_validate(request.body)
    if (body.conversationId, body.branchId) != (grant.conversation_id, grant.branch_id):
        raise AgentRequestError(
            AgentError(code="AUTH_REQUIRED", message="A chat may only close its own context")
        )
    cancelled = delegations.invalidate(
        grant.conversation_id, grant.branch_id, reason=body.reason
    )
    return JsonResponse({"cancelled": cancelled})


AGENT_DELEGATION_ROUTES = tuple(
    Route(
        methods=frozenset(methods),
        pattern="/api/agent/delegations" + path,
        handler=handler,
        body_kind=BodyKind.NONE if methods == ("GET",) else BodyKind.JSON,
        name="agent.delegation." + name,
        max_body_bytes=None if methods == ("GET",) else _MAX_BODY_BYTES,
    )
    for methods, path, handler, name in (
        (("POST",), "", _submit, "submit"),
        (("GET",), "", _list, "list"),
        (("GET",), "/executors", _executors, "executors"),
        (("GET",), "/deliveries", _deliveries, "deliveries"),
        (("POST",), "/deliveries/{deliveryId}/ack", _ack, "ack"),
        (("POST",), "/invalidate", _invalidate, "invalidate"),
        (("GET",), "/{taskId}", _task, "task"),
        (("POST",), "/{taskId}/cancel", _cancel, "cancel"),
        (("POST",), "/{taskId}/answer", _answer, "answer"),
    )
)
