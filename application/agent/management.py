"""Persistent Agent task owner. Backend code executes only in its child worker.

``AgentService`` is assembled from responsibility-focused parts that share one
lock and one ``AgentStore``:

- ``record_task_events``: task records, state transitions and the event log;
- ``submit_task``: sessions, queue admission and cancellation;
- ``respond_input``: worker input requests and the user's answers;
- ``validate_host_tool_call``: host tool admission, recording and result checks;
- ``check_native_tool`` / ``verify_native_writes``: the permission gate for the
  executor's built-in tools and the write-ahead records it keeps;
- ``apply_approval_level`` / ``judge_permission``: the user's permission level and
  the fast model that judges steps at its 'auto' setting;
- ``limit_task_budget``: tool-call and wall-time budgets per profile policy;
- ``escalate_task``: quick-to-deep handoff with verification;
- ``dispatch_tasks``: the dispatch loop that starts and settles attempts;
- ``bind_delegation_origin`` / ``deliver_task_reports``: role-chat origins,
  delegated task views and the reports owed to the chat;
- ``migrate_session_permissions``: the permission schema of stored sessions.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from core.agent.external_agents import EXECUTOR_KINDS, session_executor
from core.agent.ipc import fault
from core.agent.project import verify_project
from core.agent.storage import AgentStore
from sdk.agent import (
    AgentBackendConfig,
    AgentBackendDescriptor,
    AgentError,
    AgentHostToolCall,
    AgentInputRequest,
    AgentLimits,
    AgentNativeToolCheck,
    AgentNativeToolSettlement,
    AgentOrigin,
    AgentSession,
    AgentTaskCompletion,
    AgentTaskStatus,
)
from application.agent.apply_approval_level import StepApprovals
from application.agent.executor_registry import ExecutorRegistry
from application.agent.delegation.bind_delegation_origin import AgentDelegationOrigins
from application.agent.permissions.check_host_tool_paths import AgentAppFolders
from application.agent.permissions.check_native_tool import AgentNativeToolChecks
from application.agent.execution.dispatch_tasks import AgentTaskDispatcher
from application.agent.execution.worker_slot import WorkerSlot
from application.agent.execution.escalate_task import AgentTaskEscalation
from application.agent.execute_host_tool import AgentHostTool
from application.agent.delegation.deliver_task_reports import AgentTaskDeliveries
from application.agent.execution.limit_task_budget import AgentTaskBudget
from application.agent.permissions.migrate_session_permissions import (
    LEGACY_SIDE_EFFECT_REASON,
    PERMISSION_SCHEMA,
    SCHEMA_FIELD,
    side_effects_blocked,
    upgrade_session_profile,
)
from application.agent.execution.record_task_events import (  # noqa: F401
    _fingerprint,
    _validate_page,  # Re-exported: ``application.agent.client`` imports it from here.
)
from application.agent.execution.respond_input import AgentInputExchange
from application.agent.execution.submit_task import AgentTaskSubmission
from application.agent.supervise_worker import AgentWorkerSupervisor
from application.agent.permissions.validate_host_tool_call import AgentHostToolGate


@dataclass(frozen=True)
class AgentProfile:
    profile_id: str = "basic"
    system_policy_ref: str = "agent:default"
    skill_refs: tuple[str, ...] = ()
    tool_names: tuple[str, ...] = ()
    limits: AgentLimits = field(
        default_factory=lambda: AgentLimits(wall_time_ms=60000, max_tool_calls=20)
    )
    max_queued_per_caller: int = 8
    input_timeout_ms: int = 60000
    # Trusted host policy for future tasks; session permissions stay snapshotted.
    use_current_limits: bool = False
    native_tools: tuple[str, ...] | None = None
    """Backend built-in tools; ``None`` keeps the backend's default set."""
    tool_gate: bool = False
    """Check every built-in tool call with the host permission policy first."""
    single_write_target: bool = False
    budget_exhausted: str = "stop"
    """At a limit: ``stop``, ``escalate`` (to ``escalate_to``) or ``ask`` the user."""
    escalate_to: str | None = None

    def to_record(self) -> dict:
        return {
            SCHEMA_FIELD: PERMISSION_SCHEMA,
            "toolNames": list(self.tool_names),
            "limits": self.limits.to_wire(),
            "maxQueuedPerCaller": self.max_queued_per_caller,
            "inputTimeoutMs": self.input_timeout_ms,
            "nativeTools": (
                list(self.native_tools) if self.native_tools is not None else None
            ),
            "toolGate": self.tool_gate,
            "singleWriteTarget": self.single_write_target,
            "budgetExhausted": self.budget_exhausted,
            "escalateTo": self.escalate_to,
        }


class AgentService(
    AgentTaskSubmission,
    AgentInputExchange,
    AgentHostToolGate,
    AgentNativeToolChecks,
    AgentTaskBudget,
    AgentTaskEscalation,
    AgentTaskDispatcher,
    AgentDelegationOrigins,
    AgentTaskDeliveries,
):
    """One application-owned queue and database, with caller-bound clients.

    Construction recovers snapshots but never executes recovered queued work.
    ``start`` enables dispatch; ``resume_queue`` is the explicit recovery action.
    Origins, profiles, resource references and callbacks are supplied by the
    trusted composition root, not chosen by a role model or worker.
    """

    def __init__(
        self,
        database_path: str | Path,
        *,
        backend: AgentBackendConfig | None = None,
        profiles: Sequence[AgentProfile] = (AgentProfile(),),
        tools: Sequence[AgentHostTool] = (),
        max_queued: int = 64,
        origin_valid: Callable[[AgentOrigin], bool] | None = None,
        cancel_grace_seconds: float = 2,
        worker_command: Sequence[str] | None = None,
        worker_environment: Callable[[], Mapping[str, str]] | None = None,
        authorized_roots: Callable[[], Sequence[str]] | None = None,
        model_refs: Mapping[str, str] | None = None,
        credentials_stale: Callable[[], bool] | None = None,
        app_folders: AgentAppFolders | None = None,
        approvals: StepApprovals | None = None,
    ) -> None:
        if max_queued < 1 or cancel_grace_seconds <= 0:
            raise ValueError("Queue size and cancellation grace must be positive")
        self.profiles = {profile.profile_id: profile for profile in profiles}
        self.tools = {tool.definition.name: tool for tool in tools}
        if len(self.profiles) != len(profiles) or len(self.tools) != len(tools):
            raise ValueError("Duplicate Agent profile or tool")
        for profile in profiles:
            if (
                profile.max_queued_per_caller < 1
                or profile.input_timeout_ms < 1
                or any(name not in self.tools for name in profile.tool_names)
            ) or (
                profile.escalate_to is not None
                and profile.escalate_to not in self.profiles
            ):
                raise ValueError("Invalid Agent profile or missing host tool")
        self.backend_config = backend or AgentBackendConfig(
            backend_id="mock", backend_version="1"
        )
        self.max_queued, self.cancel_grace_seconds = max_queued, cancel_grace_seconds
        # A role origin is valid while it matches its branch's stored binding.
        self.origin_valid = origin_valid or self._bound_origin_valid
        # User-authorized folders, read when a task's permission scope is first built.
        self.authorized_roots = authorized_roots or (lambda: ())
        # Where the app resolves character references and plugin tool paths;
        # without it relative ones cannot be checked (refused, or not taken for paths).
        self.app_folders = app_folders
        # The user's permission level, read for every decision.
        self.approvals = approvals or StepApprovals()
        self.model_refs = dict(model_refs or {})
        self.executor_registry: ExecutorRegistry | None = None
        # Whether a model key changed since the running worker received its keys.
        self.credentials_stale = credentials_stale or (lambda: False)
        # Each task shows at most one confirmation while independent tasks keep moving.
        self._confirm_queue: deque[tuple[str, object]] = deque()
        self._cv = threading.Condition(threading.RLock())
        self._inflight: set[tuple[str, str]] = set()
        self._pending_completion: dict[str, AgentTaskCompletion] = {}
        self._closing = False
        self._closed = False
        self._fatal_error: AgentError | None = None
        self._thread: threading.Thread | None = None
        self._session_closes: set[str] = set()
        self._descriptor = AgentBackendDescriptor(
            backend_id=self.backend_config.backend_id,
            version=self.backend_config.backend_version,
            unavailable_reason="Worker has not started yet",
        )
        self._supervisor = AgentWorkerSupervisor(
            self.backend_config,
            handler=self._host_request,
            notification=self._notification,
            command=worker_command,
            environment=worker_environment,
        )
        self._slots = [WorkerSlot(self._supervisor)]
        self._slots[0].guard_callbacks(self)
        self._store = AgentStore(database_path)
        try:
            with self._cv, self._store.transaction():
                for record in self._store.records("session"):
                    # Sessions saved before the permission schema lose their side effects.
                    profile = upgrade_session_profile(record["profile"])
                    if profile is not record["profile"]:
                        self._store.put(
                            "session", record["sessionId"], {**record, "profile": profile}
                        )
                for task in self._tasks():
                    held = task.status == "waiting_input" and task.attempt_id is None
                    if (
                        task.status != AgentTaskStatus.QUEUED
                        and not task.status.is_terminal
                        and not held  # A handoff waiting for the user's review.
                    ):
                        self._finish(
                            task,
                            AgentTaskCompletion(
                                status="interrupted",
                                error=AgentError(
                                    code="WORKER_LOST",
                                    message="Application stopped before the task finished",
                                ),
                            ),
                        )
                self.queue_paused = any(
                    task.status == "queued" for task in self._tasks()
                )
        except BaseException:
            self._store.close()
            raise

    @property
    def store(self) -> AgentStore:
        """Expose the owned ``AgentStore`` backend for lifecycle registration."""
        return self._store

    def bind(
        self,
        origin: AgentOrigin,
        *,
        profile_ids: Sequence[str] = ("basic",),
        administrator: bool = False,
    ):
        from application.agent.client import BoundAgentClient

        if administrator and origin.kind != "user":
            raise fault(
                "AUTH_REQUIRED",
                "Only the trusted user interface can administer Agent tasks",
            )
        if any(profile_id not in self.profiles for profile_id in profile_ids):
            raise fault("INVALID_REQUEST", "Unknown Agent profile")
        return BoundAgentClient(
            self, origin.model_copy(deep=True), tuple(profile_ids), administrator
        )

    def configure_backend(
        self,
        backend: AgentBackendConfig,
        *,
        worker_environment: Callable[[], Mapping[str, str]] | None = None,
        model_refs: Mapping[str, str] | None = None,
        credentials_stale: Callable[[], bool] | None = None,
    ) -> None:
        """Finish trusted asynchronous preparation before dispatch starts."""
        with self._cv:
            self._ensure_open()
            if self._thread is not None:
                raise fault("SESSION_BUSY", "Agent dispatch has already started")
            self.backend_config = backend.model_copy(deep=True)
            self._supervisor.config = self.backend_config
            self._supervisor.environment = worker_environment
            if model_refs is not None:
                self.model_refs = dict(model_refs)
            if credentials_stale is not None:
                self.credentials_stale = credentials_stale
            self._descriptor = AgentBackendDescriptor(
                backend_id=backend.backend_id,
                version=backend.backend_version,
                unavailable_reason="Worker starts on the first task",
            )

    def start(self) -> None:
        with self._cv:
            self._ensure_open()
            if self._thread is None:
                if self.executor_registry:
                    second = WorkerSlot(AgentWorkerSupervisor(
                        self.backend_config,
                        handler=self._host_request, notification=self._notification,
                        command=self._supervisor.command, environment=self._supervisor.environment,
                    ))
                    second.guard_callbacks(self)
                    self._slots.append(second)
                for index, slot in enumerate(self._slots):
                    slot.thread = threading.Thread(
                        target=self._dispatch, args=(slot,), name=f"agent-task-dispatch-{index}", daemon=True
                    )
                    slot.thread.start()
                self._thread = self._slots[0].thread

    def _queued_sessions(self):
        for task in self._tasks():
            if task.status == "queued":
                yield AgentSession.model_validate(self._session_record(task.session_id))

    def has_queued_builtin(self) -> bool:
        with self._cv:
            return any(session_executor(s)[0] == "builtin" for s in self._queued_sessions())

    def resume_queue(self) -> None:
        with self._cv:
            self._ensure_open()
            if self.executor_registry:
                for session in self._queued_sessions():
                    if session_executor(session)[0] not in EXECUTOR_KINDS:
                        continue  # It would hold back the queue for good. Its own start fails and says why.
                    if session.project_dir or session.project_identity:
                        verify_project(session, self.authorized_roots())
                    if self.executor_registry.resolve(session) is None and (
                        session.model_ref != self.model_refs.get(session.profile_id)
                    ):
                        raise fault("SESSION_BACKEND_MISMATCH", "Queued session's model changed")
            self.queue_paused = False
            self._cv.notify_all()

    def _host_request(self, method: str, params: dict) -> object:
        with self._cv:
            task = self._task(params["taskId"])
            if task.attempt_id != params["attemptId"] or task.status.is_terminal:
                raise fault(
                    "TOOL_DENIED", "Agent callback belongs to an inactive attempt"
                )
        if method == "host.tools.invoke":
            call = AgentHostToolCall.model_validate(params["call"])
            refused = self._refuse_legacy_side_effect(task, call)
            return (refused or self._invoke_tool(task.task_id, call)).to_wire()
        if method == "host.input.request":
            return self._request_input(
                task.task_id, AgentInputRequest.model_validate(params["request"])
            ).to_wire()
        if method == "host.native.check":
            return self._check_native_tool(
                task.task_id, AgentNativeToolCheck.model_validate(params["check"])
            ).to_wire()
        if method == "host.native.settle":
            self._settle_native_tool(
                task.task_id,
                AgentNativeToolSettlement.model_validate(params["settlement"]),
            )
            return {"ok": True}
        raise fault("INVALID_REQUEST", "Unknown Agent host method")

    def _refuse_legacy_side_effect(self, task, call: AgentHostToolCall):
        """Refuse (and record) a non-read host tool of a pre-permission session."""
        with self._cv:
            tool = self.tools.get(call.name)
            if (
                tool is None
                or tool.definition.effect_kind == "read"
                or not side_effects_blocked(self._session_record(task.session_id)["profile"])
                or self._store.tool_call(task.task_id, call.call_id) is not None
            ):
                return None  # The regular gate decides (and replays known calls).
            denied = self._tool_error(
                call, "TOOL_DENIED", LEGACY_SIDE_EFFECT_REASON, state="not_applied"
            )
            with self._store.transaction():
                self._store.begin_tool(
                    task.task_id,
                    call.call_id,
                    _fingerprint(call.to_wire()),
                    call.name,
                    tool.definition.effect_kind,
                )
                self._append(task, "tool.started", {"call": call.to_wire()})
                self._store.finish_tool(task.task_id, call.call_id, denied.to_wire())
                self._append(task, "tool.completed", {"result": denied.to_wire()})
            return denied

    def close(self, *, timeout: float = 5) -> None:
        with self._cv:
            if self._closed:
                return
            self._closing = True
            for slot in self._slots:
                if slot.active:
                    with self._store.transaction():
                        task = self._task(slot.active.task_id)
                        if task.status != "cancelling":
                            self._status(task, "cancelling", "Application shutdown")
                        if slot.active.cancel_requested is None:
                            slot.active.cancel_requested = time.monotonic()
            self._cv.notify_all()
        deadline = time.monotonic() + timeout
        for slot in self._slots:
            if not slot.thread:
                continue
            slot.thread.join(timeout=max(0, deadline - time.monotonic()))
            if slot.thread.is_alive():
                raise fault(
                    "SESSION_BUSY",
                    "Host operation is still settling; Agent database ownership was retained",
                )
        with self._cv:
            if not self._closed:
                self._store.close()
                self._closed = True

    def __enter__(self) -> AgentService:
        self.start()
        return self

    def __exit__(self, *exc) -> None:
        self.close()
