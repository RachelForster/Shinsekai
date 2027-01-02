"""The tasks one role chat delegated, for the task cards on its chat stage.

The stage only knows the chat it shows. The host derives that chat's
conversation from the bridge's current history path the same way the chat
process does (``session_id_for_history_path``). The branch is the one the
running chat delegates from: launching it records the pair it was given (see
``application/chat/host/delegation_launch.py``), so a history whose active
branch changes on disk while the chat runs still lists that chat's tasks. Only
without such a record is the branch read from the history
(``legacy_active_history_branch``). Then the roleplay tasks whose origin names
that conversation and branch are kept. Every attempt of a hand-off is kept, so
the stage can draw one card per root task. Listing is read-only: it never
creates a delegation binding and never changes a task.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from application.chat.history.paths import (
    is_unc_history_path,
    resolve_history_path_for_project,
)
from core.chat_history.storage import (
    legacy_active_history_branch,
    session_id_for_history_path,
)
from sdk.agent import AgentClient, AgentTask

MAX_CHAT_TASKS = 100
_PAGE_SIZE = 1000


@dataclass(frozen=True)
class ChatTaskScope:
    """The conversation and branch a role chat delegates from."""

    conversation_id: str
    branch_id: str

    def holds(self, task: AgentTask) -> bool:
        origin = task.origin
        return (
            origin.kind == "roleplay"
            and origin.conversation_id == self.conversation_id
            and origin.branch_id == self.branch_id
        )

    def to_wire(self) -> dict[str, str]:
        return {"conversationId": self.conversation_id, "branchId": self.branch_id}


def current_chat_scope(state: Any) -> ChatTaskScope | None:
    """The scope of the chat the bridge runs now; ``None`` without one.

    A history on a network share is never probed, so it shows no cards.
    """
    session = getattr(state, "chat_session", None)
    raw = (
        str(session.get("historyPath") or "").strip()
        if isinstance(session, dict)
        else ""
    )
    if not raw or is_unc_history_path(raw):
        return None
    try:
        path = resolve_history_path_for_project(state, raw)
        if is_unc_history_path(path):
            return None
        conversation_id = session_id_for_history_path(path)
        launched = getattr(state, "chat_task_scope", None)
        if isinstance(launched, ChatTaskScope) and launched.conversation_id == conversation_id:
            return launched  # the branch the running chat delegates from
        branch_id = legacy_active_history_branch(path)
    except (OSError, ValueError):
        return None
    return ChatTaskScope(conversation_id, branch_id) if conversation_id else None


def list_chat_tasks(
    client: AgentClient,
    scope: ChatTaskScope | None,
    *,
    limit: int = MAX_CHAT_TASKS,
) -> list[AgentTask]:
    """The scope's tasks, newest first; an empty list without a scope."""
    if scope is None:
        return []
    found: list[AgentTask] = []
    cursor = None
    while True:
        page = client.list_tasks(cursor=cursor, limit=_PAGE_SIZE)
        found.extend(task for task in page.tasks if scope.holds(task))
        cursor = page.next_cursor
        if cursor is None:
            break
    # Tasks come in creation order; reversing first keeps that order for equal
    # timestamps under the stable sort.
    found.reverse()
    found.sort(key=lambda task: task.created_at, reverse=True)
    return found[:limit]


__all__ = ["ChatTaskScope", "current_chat_scope", "list_chat_tasks"]
