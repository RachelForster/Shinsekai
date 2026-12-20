"""Chat-process client of the bridge's delegation routes: requester and inbox.

The host prepares two environment variables for a chat it launches: the
bridge's base address and the chat's delegation credential. Without both,
``agent_delegation_from_environment`` returns ``None`` and the chat keeps the
disabled requester. The credential travels only in a request header; it is
never logged, put in a URL or shown by ``repr``.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from collections.abc import Mapping
from typing import Any
from urllib.parse import quote, urlencode

from application.agent.delegation.delegate_task import DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV
from frontend_bridge_core.routes.http_auth import AGENT_DELEGATION_HEADER
from sdk.agent import (
    AgentDelegatedTaskPage,
    AgentDelegationRequest,
    AgentDelivery,
    AgentError,
    AgentRequestError,
    AgentTask,
    AgentTaskReceipt,
)
from sdk.logging import get_logger

logger = get_logger(__name__)

_PREFIX = "/api/agent/delegations"
_MAX_RESPONSE_BYTES = 4 * 1024 * 1024


def _fault(code: str, message: str, *, retryable: bool = False) -> AgentRequestError:
    return AgentRequestError(AgentError(code=code, message=message, retryable=retryable))


def _segment(value: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise _fault("INVALID_REQUEST", "Agent identifier is required")
    return quote(value, safe="")


class HttpAgentDelegation:
    """``AgentRequester`` and ``AgentDelegationInbox`` over the local bridge."""

    def __init__(self, base_url: str, credential: str, *, timeout: float = 10.0) -> None:
        self._base = str(base_url).strip().rstrip("/")
        self._credential = str(credential).strip()
        self._timeout = timeout
        if not self._base or not self._credential:
            raise ValueError("delegation address and credential are required")

    def __repr__(self) -> str:
        return f"HttpAgentDelegation(base_url={self._base!r})"

    def executor_ids(self) -> tuple[str, ...]:
        """Optional discovery at chat startup. Do not hold up a conversation."""
        try:
            ids = self._call("GET", "/executors", timeout=1).get("executors")
        except AgentRequestError:
            return ()
        return tuple(i for i in ids if isinstance(i, str)) if isinstance(ids, list) else ()

    # AgentRequester
    def request_agent(self, request: AgentDelegationRequest) -> AgentTaskReceipt:
        return AgentTaskReceipt.model_validate(self._call("POST", "", request.to_wire()))

    def get_agent_task(self, task_id: str) -> AgentTask:
        return AgentTask.model_validate(self._call("GET", f"/{_segment(task_id)}"))

    def cancel_agent_task(self, task_id: str) -> AgentTask:
        return AgentTask.model_validate(self._call("POST", f"/{_segment(task_id)}/cancel", {}))

    def list_agent_tasks(self, *, recent: int = 10) -> AgentDelegatedTaskPage:
        payload = self._call("GET", "", query={"recent": int(recent)})
        return AgentDelegatedTaskPage.model_validate(payload)

    def answer_agent_question(self, task_id: str, question_id: str, answer: str) -> AgentTask:
        body = {"questionId": question_id, "answer": answer}
        return AgentTask.model_validate(self._call("POST", f"/{_segment(task_id)}/answer", body))

    # AgentDelegationInbox
    def read_deliveries(self, *, limit: int = 100) -> tuple[AgentDelivery, ...]:
        payload = self._call("GET", "/deliveries", query={"limit": int(limit)})
        return tuple(AgentDelivery.model_validate(item) for item in payload.get("deliveries", ()))

    def ack_delivery(self, delivery_id: str) -> None:
        self._call("POST", f"/deliveries/{_segment(delivery_id)}/ack", {})

    def invalidate_origin(self, *, conversation_id: str, branch_id: str, reason: str) -> None:
        body = {"conversationId": conversation_id, "branchId": branch_id, "reason": reason}
        self._call("POST", "/invalidate", body)

    def _call(
        self,
        method: str,
        path: str,
        body: Mapping[str, Any] | None = None,
        *,
        query: Mapping[str, Any] | None = None,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        url = f"{self._base}{_PREFIX}{path}" + (f"?{urlencode(query)}" if query else "")
        headers = {"Accept": "application/json", AGENT_DELEGATION_HEADER: self._credential}
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=timeout or self._timeout) as response:
                payload = json.loads(response.read(_MAX_RESPONSE_BYTES).decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise self._http_error(method, path, exc) from None
        except (OSError, ValueError) as exc:
            logger.warning("Agent delegation %s %s failed: %s", method, path, type(exc).__name__)
            raise _fault(
                "BACKEND_UNAVAILABLE", "Agent delegation service is unreachable", retryable=True
            ) from None
        if not isinstance(payload, dict):
            raise _fault("PROTOCOL_MISMATCH", "Agent delegation returned an unexpected response")
        return payload

    @staticmethod
    def _http_error(method: str, path: str, exc: urllib.error.HTTPError) -> AgentRequestError:
        try:
            payload = json.loads(exc.read(64 * 1024).decode("utf-8"))
        except (OSError, ValueError):
            payload = None
        logger.warning("Agent delegation %s %s returned HTTP %s", method, path, exc.code)
        if isinstance(payload, dict) and isinstance(payload.get("agentError"), dict):
            try:
                return AgentRequestError(AgentError.model_validate(payload["agentError"]))
            except ValueError:
                pass
        if exc.code == 403:
            return _fault("AUTH_REQUIRED", "Agent delegation credential was refused")
        return _fault("BACKEND_UNAVAILABLE", "Agent delegation request failed", retryable=True)


def agent_delegation_from_environment(
    environ: Mapping[str, str] | None = None,
) -> HttpAgentDelegation | None:
    """The chat's delegation client, if the host prepared one for this chat."""
    values = os.environ if environ is None else environ
    base_url = str(values.get(DELEGATION_BASE_URL_ENV) or "").strip()
    credential = str(values.get(DELEGATION_TOKEN_ENV) or "").strip()
    if not base_url or not credential:
        return None
    return HttpAgentDelegation(base_url, credential)


__all__ = ["HttpAgentDelegation", "agent_delegation_from_environment"]
