"""Role-chat delegation entry over the Agent runtime, keyed by a chat credential.

The host issues each launched chat a random credential bound to its
conversation and branch (``issue_credential``); the chat process presents it on
every delegation call. Only a SHA-256 digest of it is kept in memory, and a new
launch of the same branch replaces the old credential. The origin, executor
profile, backend and lifetime of each task are derived here from the grant,
never taken from the chat or its role model.
"""

from __future__ import annotations

import hashlib
import secrets
import threading
from dataclasses import dataclass
from typing import TYPE_CHECKING

from sdk.agent import (
    AgentDelegatedTaskPage,
    AgentDelegationRequest,
    AgentDelivery,
    AgentTask,
    AgentTaskReceipt,
)

if TYPE_CHECKING:
    from application.agent.runtime import AgentRuntime

DELEGATION_BASE_URL_ENV = "SHINSEKAI_AGENT_DELEGATION_URL"
"""Chat-process environment: the bridge's base address for delegation calls."""
DELEGATION_TOKEN_ENV = "SHINSEKAI_AGENT_DELEGATION_TOKEN"
"""Chat-process environment: the chat's delegation credential (never logged)."""


@dataclass(frozen=True)
class DelegationGrant:
    """What a delegation credential allows: one conversation branch."""

    conversation_id: str
    branch_id: str


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class DelegationCredentials:
    """In-memory credential registry; tokens die with the process that issued them."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._grants: dict[str, DelegationGrant] = {}

    def issue(self, conversation_id: str, branch_id: str) -> str:
        grant = DelegationGrant(conversation_id, branch_id)
        token = secrets.token_urlsafe(32)
        with self._lock:
            # One live credential per branch: a relaunch revokes the previous one.
            self._grants = {key: value for key, value in self._grants.items() if value != grant}
            self._grants[_digest(token)] = grant
        return token

    def verify(self, token: object) -> DelegationGrant | None:
        if not isinstance(token, str) or not token or len(token) > 512:
            return None
        with self._lock:
            return self._grants.get(_digest(token))

    def revoke(self, token: str) -> None:
        with self._lock:
            self._grants.pop(_digest(token), None)


class AgentDelegations:
    """What a role chat may do with the Agent, scoped by its grant."""

    def __init__(self, runtime: AgentRuntime) -> None:
        self._runtime = runtime
        self._credentials = DelegationCredentials()

    def issue_credential(self, conversation_id: str, branch_id: str) -> str:
        return self._credentials.issue(conversation_id, branch_id)

    def verify(self, token: object) -> DelegationGrant | None:
        return self._credentials.verify(token)

    def revoke(self, token: str) -> None:
        self._credentials.revoke(token)

    def _client(self, service, grant: DelegationGrant):
        from application.agent.delegation.bind_delegation_origin import DELEGATION_PROFILES

        origin = service.bind_delegation_origin(grant.conversation_id, grant.branch_id)
        return service.bind(origin, profile_ids=DELEGATION_PROFILES)

    def executor_ids(self, grant: DelegationGrant) -> list[str]:
        """Only publish candidate ids to chats. Account details and paths stay local."""
        snapshot = self._runtime.snapshot()
        if snapshot["status"] != "ready":
            return []
        self._runtime.warm_executor_options()
        candidates = []
        if snapshot["modelRef"] and not snapshot["configurationChanged"]:
            candidates.append("builtin")
        candidates.extend(
            row["id"] for row in snapshot["executors"]
            if row["adapter"] and row["enabled"] and row["installation"] == "installed"
        )
        return candidates

    def submit(self, grant: DelegationGrant, request: AgentDelegationRequest) -> AgentTaskReceipt:
        return self._runtime.delegate_task(grant.conversation_id, grant.branch_id, request)

    def list(self, grant: DelegationGrant, *, recent: int = 10) -> AgentDelegatedTaskPage:
        with self._runtime.role_service() as service:
            return service.list_delegated_tasks(self._client(service, grant), recent=recent)

    def get(self, grant: DelegationGrant, task_id: str) -> AgentTask:
        with self._runtime.role_service() as service:
            return service.delegated_task(self._client(service, grant), task_id)

    def cancel(self, grant: DelegationGrant, task_id: str) -> AgentTask:
        with self._runtime.role_service() as service:
            return service.cancel_delegated_task(
                self._client(service, grant), task_id, "Cancelled by the role chat"
            )

    def answer(
        self, grant: DelegationGrant, task_id: str, question_id: str, answer: str
    ) -> AgentTask:
        with self._runtime.role_service() as service:
            return service.answer_delegated_question(
                self._client(service, grant), task_id, question_id, answer
            )

    def read_deliveries(self, grant: DelegationGrant, *, limit: int = 100) -> tuple[AgentDelivery, ...]:
        with self._runtime.role_service() as service:
            return service.read_deliveries(self._client(service, grant), limit=limit)

    def ack(self, grant: DelegationGrant, delivery_id: str) -> None:
        with self._runtime.role_service() as service:
            service.ack_delivery(self._client(service, grant), delivery_id)

    def invalidate(self, conversation_id: str, branch_id: str, *, reason: str = "") -> int:
        """Close a branch's context (revert, clear or explicit close); host side too."""
        with self._runtime.role_service() as service:
            return service.invalidate_origin(conversation_id, branch_id, reason=reason)


__all__ = [
    "DELEGATION_BASE_URL_ENV",
    "DELEGATION_TOKEN_ENV",
    "AgentDelegations",
    "DelegationCredentials",
    "DelegationGrant",
]
