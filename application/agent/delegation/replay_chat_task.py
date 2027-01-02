"""Have the role chat tell a finished task's result again, for the user, from its stage card.

Only the user asks this: the route takes the bridge's master token (a chat's delegation
credential is refused on ``/api/agent/*``) and the role has no tool that reaches it. The host
checks that the task is one of the running chat's (its scope, see :mod:`.list_chat_tasks`)
and has ended, then hands the request to that chat process as the acknowledged
``agent-report-replay`` command. The chat schedules it as a new attempt of the task's stored
result report, one at a time and held by do-not-disturb and session behaviours like any
report (``application/chat/delegation/report_replay.py``).
"""

from __future__ import annotations

from typing import Any

from application.agent.delegation.list_chat_tasks import ChatTaskScope, current_chat_scope
from application.chat.delegation.report_replay import REPLAY_COMMAND
from sdk.agent import AgentError, AgentRequestError
from sdk.exception import AppError

ACK_TIMEOUT_SEC = 5.0


def _session_id(state: Any) -> str:
    session = getattr(state, "chat_session", None)
    return str(session.get("sessionId") or "").strip() if isinstance(session, dict) else ""


def chat_task_replay_ready(state: Any, scope: ChatTaskScope | None) -> bool:
    """Is the chat that delegates from ``scope`` running and connected to the stream?"""
    stream = getattr(state, "chat_stream", None)
    return (
        scope is not None
        and getattr(state, "chat_task_scope", None) == scope
        and bool(_session_id(state))
        and callable(getattr(stream, "send_command_and_wait_ack", None))
    )


def _not_connected() -> AppError:
    return AppError(
        "chat_session_not_connected",
        fallback_message="The current chat session is not connected to the live stream.",
        http_status=409,
    )


def replay_chat_task(state: Any, runtime: Any, task_id: str) -> None:
    """Ask the running chat to tell ``task_id``'s result again; raises when it cannot.

    The Agent runtime is only held to read the task (user access): the chat process may call
    the host itself while it takes the command.
    """
    scope = current_chat_scope(state)
    if not chat_task_replay_ready(state, scope):
        raise _not_connected()
    with runtime.access() as client:
        task = client.get_task(task_id)
    if not scope.holds(task):
        raise AgentRequestError(AgentError(code="INVALID_REQUEST", message="Not a task of the current chat"))
    if not task.status.is_terminal:
        raise AppError(
            "agent_report_replay_unavailable",
            fallback_message="This task has no result the character can tell again.",
            http_status=409,
        )
    replay = getattr(state, "chat_replay_service", None)
    if replay is not None and replay.is_active():
        raise AppError(
            "chat_replay_blocks_mutation",
            fallback_message="Cannot advance or modify the chat during replay. Exit replay first.",
            http_status=400,
        )
    root_task_id = task.root_task_id or task.task_id  # a first attempt is its own root
    command = {"type": REPLAY_COMMAND, "payload": {"taskId": task.task_id, "rootTaskId": root_task_id}}
    ack = state.chat_stream.send_command_and_wait_ack(_session_id(state), command, timeout=ACK_TIMEOUT_SEC)
    if not ack.get("delivered"):
        raise _not_connected()
    if not ack.get("ok"):
        raise AppError(
            str(ack.get("errorCode") or "chat_session_not_ready"),
            fallback_message=str(ack.get("error") or "The live chat session did not take the request."),
            http_status=int(ack.get("httpStatus") or (504 if ack.get("timedOut") else 409)),
        )


__all__ = ["chat_task_replay_ready", "replay_chat_task"]
