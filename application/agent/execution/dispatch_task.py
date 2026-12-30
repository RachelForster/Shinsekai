"""Task manager entry: route delegated work to an executor profile by effort.

The caller (a role chat that delegates, or a test) states how heavy the job
is and may name who does it. ``light`` goes to the quick executor, ``heavy`` or
anything else to the full executor, which is the user's default one unless the
caller named another: the built-in executor or a coding agent installed on this
computer. The backend, model, permissions and paths are chosen by the host; a
model cannot name them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Literal

from core.agent.ipc import fault
from core.agent.external_agents import PROVIDER_DEFAULT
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


EXECUTOR_PREFIX = "executor:"


def profile_for_effort(effort: str | None, executor: str | None = None) -> str:
    """A named installed agent always takes the job whole; the built-in one splits by effort."""
    if executor and executor != "builtin":
        return "deep"
    return "quick" if effort == "light" else "deep"


def model_for(model_refs: Mapping[str, str], profile_id: str, executor: str | None) -> str:
    if executor and profile_id == "deep":
        model_ref = model_refs.get(EXECUTOR_PREFIX + executor)
        if not model_ref:
            raise fault(
                "BACKEND_UNAVAILABLE",
                f"The executor {executor!r} is not installed on this computer",
                details={"reason": "executor_unavailable", "executor": executor},
            )
        return model_ref
    model_ref = model_refs.get(profile_id) or model_refs.get("basic")
    if not model_ref:
        raise fault("BACKEND_UNAVAILABLE", "No model is configured for the executor")
    return model_ref


def dispatch_task(
    client: AgentClient,
    *,
    backend_id: str,
    model_refs: Mapping[str, str],
    effort: str | None,
    text: str,
    request_id: str,
    context: Sequence[AgentContext] = (),
    executor: str | None = None,
    independent_executors: bool = False,
    project_dir: str | None = None,
) -> AgentTaskReceipt:
    """Create the executor session and queue the task for ``client``'s origin."""
    profile_id = profile_for_effort(effort, executor)
    external = executor not in (None, "builtin")
    model_ref = (
        PROVIDER_DEFAULT if independent_executors and external
        else model_for(model_refs, profile_id, None if independent_executors else executor)
    )
    origin = client.origin
    session = client.create_session(
        AgentSessionRequest(
            backend_id=backend_id, profile_id=profile_id, model_ref=model_ref,
            executor_id=(executor or "builtin") if independent_executors else None,
            project_dir=project_dir,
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


__all__ = ["EXECUTOR_PREFIX", "Effort", "dispatch_task", "model_for", "profile_for_effort"]
