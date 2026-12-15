"""Task manager entry: route delegated work to an executor profile by effort.

The caller (a role delegation in phase 6c, or a test) states only how heavy the
job is. ``light`` goes to the quick executor, ``heavy`` or anything else to the
full executor. The profile, backend, model, permissions and paths are chosen
by the host; a model cannot name them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Literal

from core.agent.ipc import fault
from sdk.agent import (
    AgentClient,
    AgentContext,
    AgentInput,
    AgentRequestError,
    AgentSessionRequest,
    AgentTaskReceipt,
    AgentTaskRequest,
)

Effort = Literal["light", "heavy"]


def profile_for_effort(effort: str | None) -> str:
    return "quick" if effort == "light" else "deep"


def dispatch_task(
    client: AgentClient,
    *,
    backend_id: str,
    model_refs: Mapping[str, str],
    effort: str | None,
    text: str,
    request_id: str,
    context: Sequence[AgentContext] = (),
) -> AgentTaskReceipt:
    """Create the executor session and queue the task for ``client``'s origin."""
    profile_id = profile_for_effort(effort)
    model_ref = model_refs.get(profile_id) or model_refs.get("basic")
    if not model_ref:
        raise fault("BACKEND_UNAVAILABLE", "No model is configured for the executor")
    origin = client.origin
    session = client.create_session(
        AgentSessionRequest(
            backend_id=backend_id, profile_id=profile_id, model_ref=model_ref
        )
    )
    try:
        return client.submit_task(
            AgentTaskRequest(
                request_id=request_id,
                session_id=session.session_id,
                origin=origin,
                input=AgentInput(text=text),
                context=tuple(context),
                lifetime="origin-bound" if origin.kind == "roleplay" else "detached",
            )
        )
    except AgentRequestError:
        # A refused task must not leave its fresh executor session behind.
        client.close_session(session.session_id)
        raise


__all__ = ["Effort", "dispatch_task", "profile_for_effort"]
