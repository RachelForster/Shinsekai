"""Application lifecycle for the user-facing Agent, owned by the bridge."""

from __future__ import annotations

import threading
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import Any, Callable, Iterator

from application.agent.apply_approval_level import StepApprovals, approval_level_of
from application.agent.permissions.check_host_tool_paths import AgentAppFolders
from application.agent.execute_host_tool import AgentHostTool
from application.agent.judge_permission import FastModelJudge
from application.agent.management import AgentProfile, AgentService
from application.agent.delegation.delegate_task import AgentDelegations
from application.agent.execution.dispatch_task import EXECUTOR_PREFIX, dispatch_task
from core.agent.external_agents import session_executor
from application.agent.pi_configuration import (
    prepare_executors,
    resolve_profile_models,
)
from application.agent.record_work_plan import work_plan_tool
from application.agent.skills import BUNDLED_SKILL_REFS
from application.agent.execution.task_profiles import (
    DEEP_NATIVE_TOOLS,
    DEEP_PROFILE,
    EXECUTOR_INPUT_TIMEOUT_MS,
    QUICK_PROFILE,
)
from application.remote.manage_paired_devices import remote_config_lock
from config.models.system_settings import AgentApprovalLevel
from core.agent.ipc import fault
from sdk.agent import (
    AGENT_REFUSAL_QUEUE_PAUSED,
    AgentBackendConfig,
    AgentClient,
    AgentDelegationRequest,
    AgentError,
    AgentLimits,
    AgentOrigin,
    AgentRequestError,
    AgentSessionRequest,
    AgentTaskReceipt,
)


UI_ORIGIN = AgentOrigin(kind="user", caller_id="shinsekai-assistant")
# The drawer keeps the main chat model, its full built-in tool set and no
# budget, but every built-in call passes the same host gate as quick/deep:
# inside the authorized folders the policy allows, elsewhere the user decides.
ASSISTANT_PROFILE = AgentProfile(
    skill_refs=BUNDLED_SKILL_REFS,
    limits=AgentLimits(),
    use_current_limits=True,
    native_tools=DEEP_NATIVE_TOOLS,
    tool_gate=True,
    input_timeout_ms=EXECUTOR_INPUT_TIMEOUT_MS,
)
# The character library: media folders the character use case stores files in
# (``profile_mutations.save_character_profile``: upload, voice and model dirs).
CHARACTER_MEDIA = ("sprite", "speech", "models")


def agent_app_folders(layout) -> AgentAppFolders:
    """The app folders of a ``StorageLayout``; the bridge works in its project root."""
    return AgentAppFolders(
        root=str(layout.project_root),
        library=tuple(str(layout.media_dir(category)) for category in CHARACTER_MEDIA),
    )


class AgentRuntime:
    """Keep history readable while Pi installation/configuration is unavailable.

    Preparation runs in a cancellable background thread. Only this owner may
    switch configuration, and recovered queued tasks require explicit resume.
    Closing a panel has no effect on this application-owned lifecycle.
    """

    def __init__(
        self,
        config_manager,
        root: str | Path,
        *,
        tools: tuple[AgentHostTool, ...] = (),
        prepare: Callable = prepare_executors,
        service_factory: Callable = AgentService,
        app_folders: AgentAppFolders | None = None,
    ) -> None:
        self.config_manager = config_manager
        self.root = Path(root).resolve()
        self.app_folders = app_folders
        self._prepare = prepare
        self._service_factory = service_factory
        self._tools = tools = (work_plan_tool(), *tools)
        names = tuple(tool.definition.name for tool in tools)
        self._profile = replace(ASSISTANT_PROFILE, tool_names=names)
        read_only = tuple(
            tool.definition.name
            for tool in tools
            if tool.definition.effect_kind == "read"
        )
        self._profiles = (
            self._profile,
            replace(QUICK_PROFILE, tool_names=read_only),
            replace(DEEP_PROFILE, tool_names=names),
        )
        if not all(profile.tool_gate for profile in self._profiles):
            raise ValueError("Every Agent profile must check built-in tools")
        self._approvals = StepApprovals(
            lambda: approval_level_of(self._system_config()), FastModelJudge(config_manager)
        )
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._service: AgentService | None = None
        self._setup = None
        self._status = "idle"
        self._phase = ""
        self._progress = 0.0
        self._error: AgentError | None = None
        self._storage_hub: Any = None
        # Role-chat delegation: credentials, submission and reports.
        self.delegations = AgentDelegations(self)

    def bind_storage_hub(self, hub: Any) -> None:
        """Bind an instance-scoped ``StorageHub`` to track the owned ``AgentStore``."""
        with self._lock:
            self._storage_hub = hub
            service = self._service
        if hub is not None and service is not None:
            store = getattr(service, "store", None)
            if store is not None:
                hub.register_or_replace(store)

    def _register_agent_store(self, service: Any) -> None:
        hub = self._storage_hub
        store = getattr(service, "store", None) if service is not None else None
        if hub is not None and store is not None:
            hub.register_or_replace(store)

    def start(self) -> None:
        with self._lock:
            self._ensure_open()
            if self._thread is not None and self._thread.is_alive():
                return
            if self._status == "ready":
                changed = self._changed_profiles()
                if not changed:
                    return
                with self.access() as client:
                    if self._busy(client, changed):
                        raise fault(
                            "SESSION_BUSY",
                            "Finish or cancel pending Agent tasks before changing the model",
                        )
            self._status, self._phase, self._progress = "preparing", "configure", 0.0
            self._error = None
            self._thread = threading.Thread(
                target=self._initialize, name="agent-runtime-prepare", daemon=True
            )
            self._thread.start()

    def _initialize(self) -> None:
        try:
            with self._lock:
                if self._stop.is_set():
                    return
                if self._service is None:
                    self._service = self._service_factory(
                        self.root / "agent.sqlite",
                        backend=AgentBackendConfig(
                            backend_id="pi", backend_version="1"
                        ),
                        profiles=self._profiles,
                        tools=self._tools,
                        authorized_roots=self._authorized_roots,
                        approvals=self._approvals,
                        app_folders=self.app_folders,
                    )
                self._register_agent_store(self._service)
            setup = self._prepare(
                self.config_manager,
                root=self.root,
                update_task=self._update_progress,
                is_interrupted=self._stop.is_set,
            )
            with self._lock:
                if self._stop.is_set():
                    return
                # Configuration changes are allowed only after pending work has
                # settled. Never transfer queued work to a different model.
                if self._setup is not None:
                    self._service.close()
                    self._service = self._service_factory(
                        self.root / "agent.sqlite",
                        backend=setup.backend,
                        profiles=self._profiles,
                        tools=self._tools,
                        worker_environment=setup.worker_environment,
                        authorized_roots=self._authorized_roots,
                        approvals=self._approvals,
                        model_refs=self._model_refs(setup),
                        credentials_stale=getattr(setup, "credentials_stale", None),
                        app_folders=self.app_folders,
                    )
                else:
                    self._service.configure_backend(
                        setup.backend,
                        worker_environment=setup.worker_environment,
                        model_refs=self._model_refs(setup),
                        credentials_stale=getattr(setup, "credentials_stale", None),
                    )
                self._register_agent_store(self._service)
                self._service.executor_registry = getattr(setup, "registry", None)
                if self._service.executor_registry:
                    self._service.executor_registry.configure(self.root, setup.backend)
                self._setup = setup
                self._service.start()
                self._status, self._phase, self._progress = "ready", "ready", 1.0
        except Exception as exc:
            with self._lock:
                if not self._stop.is_set():
                    self._status = "error"
                    self._error = (
                        exc.error
                        if isinstance(exc, AgentRequestError)
                        else AgentError(
                            code="BACKEND_UNAVAILABLE",
                            message="Agent preparation failed; check the model configuration and network, then retry",
                            retryable=True,
                        )
                    )

    def _system_config(self):
        return getattr(getattr(self.config_manager, "config", None), "system_config", None)

    def _authorized_roots(self) -> tuple[str, ...]:
        return tuple(getattr(self._system_config(), "agent_authorized_dirs", None) or ())

    def set_approval_level(self, level: AgentApprovalLevel, *, confirmed: bool = False) -> None:
        """Change the user's permission level; the next decision reads it.

        ``full`` runs everything without asking, so it needs ``confirmed``: the
        user's yes to the warning.
        """
        if level == "full" and not confirmed:
            raise fault("INVALID_REQUEST", "Full access needs the user's confirmation")
        with remote_config_lock():
            config = self.config_manager.config
            config.system_config = config.system_config.model_copy(
                update={"agent_approval_level": level}
            )
            self.config_manager.save_system_config()

    @staticmethod
    def _model_refs(setup) -> dict[str, str]:
        refs = dict(getattr(setup, "model_refs", None) or {})
        if setup.model_ref:
            refs.setdefault("basic", setup.model_ref)
        return refs

    def _changed_profiles(self) -> set[str]:
        """Profiles whose model or credential slot differs from the worker's.

        A new key in the same slot needs no new setup: the dispatcher restarts
        the idle worker before the next attempt instead.
        """
        pinned = self._model_refs(self._setup)
        try:
            current = resolve_profile_models(self.config_manager)
        except Exception:
            if not getattr(self._setup, "registry", None):
                raise
            return set(pinned)
        if not pinned:
            return set(current)
        slots = dict(getattr(self._setup, "credential_slots", None) or {})
        # Legacy setups pin only "basic". Only complete snapshots track the executor set.
        changed = {
            key for key in pinned.keys() ^ current.keys()
            if key.startswith(EXECUTOR_PREFIX)
        } if EXECUTOR_PREFIX + "builtin" in pinned else set()
        for profile, reference in pinned.items():
            if profile not in current:
                continue
            binding = current[profile]
            current_slot = getattr(binding, "credential_slot", None)
            if binding.reference != reference or current_slot != slots.get(
                profile, current_slot
            ):
                changed.add(profile)
        return changed

    def _busy(self, client, changed: set[str]) -> bool:
        """Running work blocks any restart; queued work only on its own profile."""
        tasks = client.list_tasks(
            statuses=("queued", "running", "waiting_input", "cancelling"), limit=1000
        ).tasks
        if any(task.status != "queued" for task in tasks):
            return True
        if not tasks:
            return False
        sessions = {
            session.session_id: session
            for session in client.list_sessions(limit=1000).sessions
        }
        pinned = self._model_refs(self._setup)
        stale_models = {pinned[key] for key in changed if key in pinned and key.startswith(EXECUTOR_PREFIX)}
        for task in tasks:
            session = sessions.get(task.session_id)
            if session is not None and getattr(self._setup, "registry", None):
                if session_executor(session)[0] != "builtin":
                    continue
            if session is None or session.profile_id in changed or session.model_ref in stale_models:
                return True
        return False

    def _update_progress(self, **values) -> None:
        with self._lock:
            if not self._stop.is_set():
                self._phase = str(values.get("phase", self._phase))
                self._progress = max(
                    0.0, min(1.0, float(values.get("progress", self._progress)))
                )

    def _ensure_open(self) -> None:
        if self._stop.is_set():
            raise fault("BACKEND_UNAVAILABLE", "Agent runtime is shutting down")

    def _available_service(self, ready: bool) -> AgentService:
        self._ensure_open()
        if self._service is None:
            raise AgentRequestError(
                AgentError(
                    code="BACKEND_UNAVAILABLE",
                    message="Agent history is initializing",
                    retryable=True,
                )
            )
        if ready and self._status != "ready":
            raise AgentRequestError(
                self._error
                or AgentError(
                    code="BACKEND_UNAVAILABLE",
                    message="Agent runtime is preparing",
                    retryable=True,
                )
            )
        return self._service

    @contextmanager
    def access(self, *, ready: bool = False) -> Iterator[AgentClient]:
        with self._lock:
            yield self._available_service(ready).bind(UI_ORIGIN, administrator=True)

    @contextmanager
    def role_service(self, *, ready: bool = False) -> Iterator[AgentService]:
        """The service for role-chat calls; callers bind their own role origin."""
        with self._lock:
            yield self._available_service(ready)

    def snapshot(self) -> dict:
        with self._lock:
            changed = False
            if self._setup is not None and not self._stop.is_set():
                try:
                    changed = bool(self._changed_profiles())
                except AgentRequestError:
                    changed = True
            return {
                "status": self._status,
                "phase": self._phase,
                "progress": self._progress,
                "backendId": "pi",
                "modelRef": self._setup.model_ref if self._setup else None,
                "configurationChanged": changed,
                "executors": self._setup.registry.inventory() if getattr(self._setup, "registry", None) else [],
                "queuePaused": bool(self._service and self._service.queue_paused),
                "queueNeedsBuiltin": bool(
                    self._service and self._service.queue_paused and self._service.has_queued_builtin()
                ),
                "approvalLevel": approval_level_of(self._system_config()),
                "error": self._error.to_wire() if self._error else None,
            }

    def executor_options(self, *, payload=None, refresh=False):
        with self._lock:
            registry = self._available_service(True).executor_registry
            if not registry:
                raise fault("CAPABILITY_UNSUPPORTED", "Executor discovery is unavailable")
            if refresh:
                registry.discovery.refresh(force=True)
            return registry.discovery.view(payload)

    def warm_executor_options(self):
        with self._lock:
            registry = getattr(self._setup, "registry", None)
            if registry and self.app_folders is not None and self._status == "ready":
                registry.discovery.refresh()

    def _builtin_changed(self) -> bool:
        if self._changed_profiles():
            return True
        registry = getattr(self._setup, "registry", None)
        if registry and registry.builtin_error:
            raise AgentRequestError(registry.builtin_error)
        return False

    def create_session(self):
        with self.access(ready=True) as client:
            if self._builtin_changed():
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Apply the current model configuration before creating a session",
                )
            return client.create_session(
                AgentSessionRequest(
                    backend_id=self._setup.backend.backend_id,
                    profile_id="basic",
                    model_ref=self._setup.model_ref,
                )
            )

    def dispatch_task(
        self,
        origin: AgentOrigin,
        *,
        effort: str | None,
        text: str,
        request_id: str,
        context: tuple = (),
        executor: str | None = None,
    ) -> AgentTaskReceipt:
        """Task-manager entry for delegated work: ``light`` -> quick, else deep."""
        with self.access(ready=True):
            if executor is None and self._service.executor_registry:
                executor = self._service.executor_registry.choose(text, effort, builtin_changed=self._builtin_changed)
            if executor in (None, "builtin") and self._builtin_changed():
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Apply the current model configuration before submitting tasks",
                )
            client = self._service.bind(origin, profile_ids=("quick", "deep"))
            return dispatch_task(
                client,
                backend_id=self._setup.backend.backend_id,
                model_refs=self._model_refs(self._setup),
                effort=effort,
                text=text,
                request_id=request_id,
                context=context,
                executor=executor,
                independent_executors=self._service.executor_registry is not None,
            )

    def delegate_task(
        self, conversation_id: str, branch_id: str, request: AgentDelegationRequest
    ) -> AgentTaskReceipt:
        """Queue a role chat's job on the quick or deep executor, bound to its context."""
        with self._lock:
            service = self._available_service(True)
            if service.queue_paused:
                raise fault(
                    "SESSION_BUSY",
                    "Queued tasks are paused; resume them in the Agent panel first",
                    details={"reason": AGENT_REFUSAL_QUEUE_PAUSED},
                )
            if not request.executor and not request.continue_from:
                self.warm_executor_options()
            return service.delegate_task(
                conversation_id,
                branch_id,
                request,
                backend_id=self._setup.backend.backend_id,
                model_refs=self._model_refs(self._setup),
                builtin_changed=self._builtin_changed,
            )

    def resume_queue(self) -> None:
        with self.access(ready=True):
            if self._service.has_queued_builtin() and self._builtin_changed():
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "Apply the current model configuration before resuming the queue",
                )
            self._service.resume_queue()

    def close(self, *, timeout: float = 5) -> None:
        # Downloads and worker shutdown may call back into the runtime.
        with self._lock:
            self._stop.set()
            self._status = "stopped"
            service = self._service
        if service is not None:
            service.close(timeout=timeout)
