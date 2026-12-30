"""Role-chat origins: one stable binding per conversation branch, revoked on purpose.

A role chat is known by its conversation and branch. Its first delegation
creates a binding with a generated chat instance and context epoch 0, stored in
``agent.sqlite``; a restart reuses it, so work and reports survive a crash.
Only an explicit close, revert or clear (``invalidate_origin``) moves the epoch
on: the branch's bound tasks are cancelled and its unread deliveries dropped.
The chat never names an instance or epoch; the host derives them here.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping

from core.agent.ipc import fault
from core.agent.external_agents import PLAN_TOOL, executor_capabilities, require_executor, session_executor
from core.agent.project import bind_project
from sdk.agent import (
    AGENT_REFUSAL_CONFIGURATION,
    AgentDelegatedTask,
    AgentDelegatedTaskPage,
    AgentDelegationRequest,
    AgentInput,
    AgentOrigin,
    AgentSession,
    AgentTask,
    AgentTaskReceipt,
    AgentTaskRequest,
)
from application.agent.execution.dispatch_task import dispatch_task, profile_for_effort
from application.agent.execution.record_task_events import (
    AgentTaskRecords,
    _caller,
    _fingerprint,
    _id,
    _now,
)

DELEGATION_PROFILES = ("quick", "deep")
MAX_RECENT_DELEGATIONS = 50
_BINDING = "delegation_origin"
_REQUEST = "delegation_request"
_UNSPECIFIED_TURN = "unspecified"
_MAX_KEY_LENGTH = 200


def _binding_key(conversation_id: str, branch_id: str) -> str:
    return _fingerprint({"conversationId": conversation_id, "branchId": branch_id})


def _scope(value: str) -> str:
    if type(value) is not str or not value.strip() or len(value) > _MAX_KEY_LENGTH:
        raise fault("INVALID_REQUEST", "Invalid conversation or branch")
    return value


class AgentDelegationOrigins(AgentTaskRecords):
    """Origin bindings, origin validity and the role chat's task views."""

    def _binding(self, conversation_id: str, branch_id: str) -> dict | None:
        return self._store.get(_BINDING, _binding_key(conversation_id, branch_id))

    def bind_delegation_origin(
        self, conversation_id: str, branch_id: str, *, source_turn_id: str | None = None
    ) -> AgentOrigin:
        """The current origin of a role chat; created on first use, kept across restarts."""
        conversation_id, branch_id = _scope(conversation_id), _scope(branch_id)
        with self._cv:
            self._ensure_open()
            binding = self._binding(conversation_id, branch_id)
            if binding is None:
                binding = {
                    "conversationId": conversation_id,
                    "branchId": branch_id,
                    "chatInstanceId": _id("ci"),
                    "contextEpoch": 0,
                }
                with self._store.transaction():
                    self._store.put(
                        _BINDING, _binding_key(conversation_id, branch_id), binding
                    )
            return AgentOrigin(
                kind="roleplay",
                caller_id=f"roleplay:{binding['chatInstanceId']}",
                conversation_id=conversation_id,
                branch_id=branch_id,
                chat_instance_id=binding["chatInstanceId"],
                source_turn_id=source_turn_id or _UNSPECIFIED_TURN,
                context_epoch=binding["contextEpoch"],
            )

    def _bound_origin_valid(self, origin: AgentOrigin) -> bool:
        """Default ``origin_valid``: a role origin must match its branch's current binding."""
        if origin.kind != "roleplay":
            return True
        binding = self._binding(origin.conversation_id, origin.branch_id)
        return binding is not None and (
            binding["chatInstanceId"],
            binding["contextEpoch"],
        ) == (origin.chat_instance_id, origin.context_epoch)

    def invalidate_origin(
        self, conversation_id: str, branch_id: str, *, reason: str = ""
    ) -> int:
        """Close the branch's current context; returns how many tasks were cancelled.

        The epoch moves first, so tasks cancelled here leave no report behind.
        Tasks the user detached keep running. A branch never bound is a no-op.
        """
        with self._cv, self._store.transaction():
            self._ensure_open()
            binding = self._binding(conversation_id, branch_id)
            if binding is None:
                return 0
            instance = binding["chatInstanceId"]
            self._store.put(
                _BINDING,
                _binding_key(conversation_id, branch_id),
                {
                    **binding,
                    "contextEpoch": binding["contextEpoch"] + 1,
                    "invalidatedAt": _now().isoformat(),
                },
            )
            cancelled = 0
            for task in self._tasks():
                origin = task.origin
                if (
                    origin.kind == "roleplay"
                    and task.lifetime == "origin-bound"
                    and not task.status.is_terminal
                    and (origin.conversation_id, origin.branch_id, origin.chat_instance_id)
                    == (conversation_id, branch_id, instance)
                ):
                    self._cancel(task, reason or "The conversation context was closed")
                    cancelled += 1
            self._void_deliveries(conversation_id, branch_id, instance)
            self._cv.notify_all()
            return cancelled

    def delegate_task(
        self,
        conversation_id: str,
        branch_id: str,
        request: AgentDelegationRequest,
        *,
        backend_id: str,
        model_refs: Mapping[str, str],
        builtin_changed: Callable[[], bool] = lambda: False,
    ) -> AgentTaskReceipt:
        """Queue a role-delegated job, origin-bound to the chat's current context.

        A repeated ``request_id`` with the same content returns the first
        receipt without creating another executor session.
        """
        if request.context_refs:
            raise fault("INVALID_REQUEST", "Resource references are not supported yet")
        with self._cv:
            origin = self.bind_delegation_origin(
                conversation_id, branch_id, source_turn_id=request.source_turn_id
            )
            client = self.bind(origin, profile_ids=DELEGATION_PROFILES)
            request_id = request.request_id or _id("dr")
            key = _fingerprint({"caller": _caller(origin), "requestId": request_id})
            payload = request.model_copy(update={"request_id": None}).to_wire()
            for optional in ("requires", "continueFrom", "projectDir"):
                if payload[optional] is None:
                    payload.pop(optional)  # Preserve historical retry fingerprints.
            content = _fingerprint(payload)
            previous = self._store.get(_REQUEST, key)
            if previous is not None:
                if previous["fingerprint"] != content:
                    raise fault(
                        "IDEMPOTENCY_CONFLICT", "Request ID was reused with different content"
                    )
                task = self._authorize_task(previous["taskId"], client)
                return AgentTaskReceipt(task_id=task.task_id, status=task.status)
            executor = request.executor or "builtin"
            require_executor(executor)
            if not request.executor and not request.continue_from and self.executor_registry:
                executor = self.executor_registry.choose(
                    request.task, request.effort, project=bool(request.project_dir),
                    requires=request.requires, builtin_changed=builtin_changed,
                )
            profile_id = profile_for_effort(request.effort, executor)
            prior = None
            if request.continue_from:
                prior = self._delegated_head(client, request.continue_from)
                if not self._visible(prior.origin, client):
                    raise fault("AUTH_REQUIRED", "The previous task belongs to a different chat")
                session = AgentSession.model_validate(self._session_record(prior.session_id))
                executor, _ = session_executor(session)
                profile_id = session.profile_id
                if request.executor and request.executor != executor:
                    raise fault("SESSION_BACKEND_MISMATCH", "A continuation must keep its executor")
                if request.project_dir:
                    bound = bind_project(request.project_dir, self.authorized_roots())
                    if bound != (session.project_dir, session.project_identity):
                        raise fault("SESSION_BACKEND_MISMATCH", "A continuation must keep its project")
                if executor == "builtin" and session.model_ref != (
                    model_refs.get(profile_id) or model_refs.get("basic")
                ):
                    raise fault("SESSION_BACKEND_MISMATCH", "The previous model binding changed")
            if executor == "builtin" and builtin_changed():
                raise fault(
                    "SESSION_BUSY",
                    "The model configuration changed; apply it in the Agent panel first",
                    details={"reason": AGENT_REFUSAL_CONFIGURATION},
                )
            if request.requires:
                profile = self.profiles[profile_id]
                caps = executor_capabilities(executor)
                if request.requires == "app_tools":
                    supported = caps.host_tools and any(
                        name != PLAN_TOOL and (caps.host_tool_names is None or name in caps.host_tool_names)
                        for name in profile.tool_names
                    )
                else:
                    # Even Claude's hook defers unmapped tools to the program's own rules.
                    supported = profile.tool_gate and caps.native_permission_scope == "each_native_tool"
                if not supported:
                    raise fault(
                        "CAPABILITY_UNSUPPORTED",
                        f"Executor {executor} cannot provide {request.requires}",
                        details={"reason": "executor_capability", "requires": request.requires},
                    )
            if prior is not None:
                receipt = client.submit_task(AgentTaskRequest(
                    request_id=request_id, session_id=prior.session_id, origin=origin,
                    input=AgentInput(text=request.task), context=request.context,
                    lifetime="origin-bound", continue_from=prior.task_id,
                ))
            else:
                receipt = dispatch_task(
                    client,
                    backend_id=backend_id,
                    model_refs=model_refs,
                    effort=request.effort,
                    text=request.task,
                    request_id=request_id,
                    context=request.context,
                    executor=executor if self.executor_registry else request.executor,
                    independent_executors=self.executor_registry is not None,
                    project_dir=request.project_dir,
                )
            with self._store.transaction():
                self._store.put(
                    _REQUEST, key, {"fingerprint": content, "taskId": receipt.task_id}
                )
            return receipt

    def _delegated_head(self, client, task_id: str) -> AgentTask:
        if client.origin.kind != "roleplay":
            raise fault("AUTH_REQUIRED", "Only the role chat uses delegation views")
        return self._chain_head(self._authorize_task(task_id, client))

    def delegated_task(self, client, task_id: str) -> AgentTask:
        """The task carrying the job now; a root ID follows its quick-to-deep handoff."""
        with self._cv:
            self._ensure_open()
            return self._delegated_head(client, task_id)

    def cancel_delegated_task(self, client, task_id: str, reason: str = "") -> AgentTask:
        with self._cv:
            self._ensure_open()
            head = self._delegated_head(client, task_id)
            return self.cancel_task(client, head.task_id, reason).task

    def answer_delegated_question(
        self, client, task_id: str, question_id: str, answer: str
    ) -> AgentTask:
        with self._cv:
            self._ensure_open()
            head = self._delegated_head(client, task_id)
            return self.answer_role_question(client, head.task_id, question_id, answer)

    def list_delegated_tasks(self, client, *, recent: int = 10) -> AgentDelegatedTaskPage:
        """Every unfinished job of the chat plus its ``recent`` latest finished ones."""
        if type(recent) is not int or not 0 <= recent <= MAX_RECENT_DELEGATIONS:
            raise fault("INVALID_REQUEST", "Invalid number of recent tasks")
        if client.origin.kind != "roleplay":
            raise fault("AUTH_REQUIRED", "Only the role chat uses delegation views")
        with self._cv:
            self._ensure_open()
            heads = [
                task
                for task in self._tasks()
                if task.escalated_to is None and self._visible(task.origin, client)
            ]
            finished = sorted(
                (task for task in heads if task.status.is_terminal),
                key=lambda task: task.updated_at,
            )
            chosen = {task.task_id for task in heads if not task.status.is_terminal}
            chosen.update(task.task_id for task in (finished[-recent:] if recent else ()))
            return AgentDelegatedTaskPage(
                tasks=[
                    AgentDelegatedTask(task=task, pending_input=self._pending_input(task))
                    for task in heads
                    if task.task_id in chosen
                ]
            )
