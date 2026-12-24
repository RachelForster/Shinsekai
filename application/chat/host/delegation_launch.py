"""Hand a launched role chat its delegation credential.

The host issues one credential per conversation branch (a relaunch replaces the previous
one) and passes it to the chat in the launch environment, next to the bridge address the
chat process calls back. The conversation and branch are derived from the chat's history
exactly as the chat process derives them, so the reports it polls are its own.

The same pair is kept on the bridge state (``chat_task_scope``) for as long as this launch
runs: the stage's task cards list the tasks of the branch the chat delegates from, even if
the history's active branch changes on disk meanwhile (see
:func:`application.agent.delegation.list_chat_tasks.current_chat_scope`).

The credential lives only in that environment: it is never logged, never put in a URL and
never shown by ``repr`` (``LaunchPlan.environment`` is left out of it). A chat without a
history, a bridge address or a running Agent gets neither variable, even if the host
process happens to carry stale ones.
"""

from __future__ import annotations

import json
from dataclasses import replace
from typing import Any

from application.agent.delegation.delegate_task import DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV
from application.agent.delegation.list_chat_tasks import ChatTaskScope
from application.chat.history.paths import is_unc_history_path
from application.chat.host.ports import LaunchPlan, LaunchRejected
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
from core.chat_history.storage import legacy_active_history_branch, session_id_for_history_path
from sdk.logging import get_logger

logger = get_logger(__name__)

DELEGATION_ENV_KEYS = (DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV)


def _launch_history(environment: dict[str, str]) -> str:
    try:
        launch_config = json.loads(environment.get(CHAT_LAUNCH_CONFIG_ENV) or "{}")
    except ValueError:
        return ""
    history = launch_config.get("history") if isinstance(launch_config, dict) else None
    return history.strip() if isinstance(history, str) else ""


def _launch_scope(history: str) -> ChatTaskScope | None:
    """What the chat process will name its conversation and branch (``agent_delegation``)."""
    try:
        return ChatTaskScope(session_id_for_history_path(history), legacy_active_history_branch(history))
    except Exception as error:  # noqa: BLE001 - the chat simply starts without delegation
        logger.warning("Chat delegation scope not derived", extra={
            "event": "chat.agent_delegation.scope_failed", "error_type": type(error).__name__})
        return None


def grant_delegation(state: Any, plan: LaunchPlan | LaunchRejected) -> LaunchPlan | LaunchRejected:
    """``plan`` with this chat's delegation variables, and never anyone else's."""
    if not isinstance(plan, LaunchPlan):
        return plan
    environment = {key: value for key, value in plan.environment.items() if key not in DELEGATION_ENV_KEYS}
    history = _launch_history(environment)
    base_url = str(getattr(getattr(state, "chat_stream", None), "http_base", "") or "").strip().rstrip("/")
    delegations = getattr(getattr(getattr(state, "services", None), "agent", None), "delegations", None)
    issuing = bool(history and base_url and delegations is not None)
    # A history on a network share is only resolved when a credential needs it (as before).
    scope = _launch_scope(history) if history and (issuing or not is_unc_history_path(history)) else None
    try:
        state.chat_task_scope = scope
    except AttributeError:  # a frozen or slotted test double
        pass
    if issuing and scope is not None:
        try:
            token = delegations.issue_credential(scope.conversation_id, scope.branch_id)
        except Exception as error:  # noqa: BLE001 - the chat simply starts without delegation
            logger.warning("Agent delegation credential not issued", extra={
                "event": "chat.agent_delegation.credential_failed", "error_type": type(error).__name__})
        else:
            environment[DELEGATION_BASE_URL_ENV] = base_url
            environment[DELEGATION_TOKEN_ENV] = token
    return replace(plan, environment=environment)


__all__ = ["DELEGATION_ENV_KEYS", "grant_delegation"]
