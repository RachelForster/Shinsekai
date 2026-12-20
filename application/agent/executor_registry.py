"""Resolve only the selected program. Keep the process binding out of model tables."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from application.agent.execution.dispatch_task import profile_for_effort
from application.agent.executor_discovery import ExecutorDiscovery
from core.agent.external_agents import (
    EXTERNAL_AGENTS, PROGRAMS, PROVIDER_DEFAULT, executor_capabilities,
    find_external_agent, installation_ref, session_executor,
)
from core.agent.ipc import fault
from core.agent.executor_preferences import Choice, ExecutorSettings, Inventory
from core.agent.executor_catalog import pi_catalog
from core.agent.executor_quota import QuotaBackoff, quota_fault
from core.agent.route_executor import score
from sdk.agent import AgentBackendConfig, AgentError, AgentRequestError, AgentSession, AgentTaskCompletion


@dataclass(frozen=True)
class Installation:
    kind: str
    executable: Path
    reference: str

    def worker_config(self, backend: AgentBackendConfig) -> AgentBackendConfig:
        # In particular, omit Pi's runtime, credentials, skills and model tables.
        policy = backend.options.get("policies", {}).get("agent:external")
        return AgentBackendConfig(
            backend_id=backend.backend_id,
            backend_version=backend.backend_version,
            state_ref=backend.state_ref,
            options={
                "executor": {
                    "id": self.kind, "reference": self.reference, "executable": str(self.executable),
                },
                "policies": {"agent:external": policy},
            },
        )


def _detect(kind: str) -> tuple[str, Path | None]:
    try:
        path = find_external_agent(kind)
        if path is not None and path.is_file():
            return "installed", path
        return "missing", None
    except (OSError, RuntimeError):
        return "unknown", None


class ExecutorRegistry:
    """Per-runtime settings, with a fresh installation check at admission and launch."""

    def __init__(
        self, config_manager, prepare_runtime: Callable, builtin_error: AgentError | None = None,
    ):
        self.config_manager = config_manager
        self.prepare_runtime = prepare_runtime
        self.builtin_error = builtin_error
        self.runtime_state = "deferred"
        self.runtime_path: str | None = None
        self.runtime_checked_at: str | None = None
        self.runtime_error: AgentError | None = None
        self.settings: ExecutorSettings | None = None
        self.pi_models = Inventory()
        self.quota = QuotaBackoff({})
        self.last_attempt: dict[str, tuple[str, str]] = {}

    def configure(self, root: Path, backend: AgentBackendConfig) -> None:
        self.settings = ExecutorSettings(root)
        self.quota = QuotaBackoff(backend.options)
        self.pi_models = Inventory(models=pi_catalog(backend.options.get("models", {})))
        self.discovery = ExecutorDiscovery(self, self.settings)

    def choose(self, text: str, effort: str | None, *, requires=None, project=False, builtin_changed=None) -> str:
        if not self.settings:
            return "builtin"
        prefs = self.settings.preferences.get()
        if prefs.primary != "auto":
            return prefs.primary
        light = effort == "light"
        choice = prefs.defaults.get("builtin", Choice())
        binding = self.quota.builtin(profile_for_effort(effort), choice.model)
        blocked = self.quota.blocked(binding)
        if requires in ("app_tools", "native_checks"):
            if blocked:
                raise quota_fault("The required Pi model recently reported a billing or quota limit")
            return "builtin"
        candidates = {}
        if not (blocked or self.builtin_error or self.runtime_error or (builtin_changed and builtin_changed())):
            candidates["builtin"] = score("builtin", text, project=project, light=light,
                                          inventory=self.pi_models, choice=choice)
        for kind in EXTERNAL_AGENTS:
            if not self.enabled(kind):
                continue
            info = self.settings.inventory[kind].get()
            choice = info.resolve(prefs.defaults.get(kind, Choice()))
            if choice is None:
                continue
            rating = score(kind, text, project=project, light=light, inventory=info, choice=choice)
            if rating is None:
                continue
            try:
                program = self.bind(kind)
            except AgentRequestError:
                continue
            if self.quota.blocked((program.reference, choice.model)):
                continue
            attempt = self.last_attempt.get(program.reference)
            if attempt and attempt[0] == "auth_required" and datetime.fromisoformat(attempt[1]).timestamp() >= info.checked:
                continue
            candidates[kind] = rating
        if candidates:
            return max(candidates, key=candidates.get)
        if blocked:
            raise quota_fault("No eligible executor is available after a provider billing or quota limit")
        # Keep the usual explanatory error when the built-in model needs configuration.
        return "builtin"

    def defaults(self, kind: str) -> Choice:
        if not self.settings:
            return Choice()
        selected = self.settings.preferences.get().defaults.get(kind, Choice())
        if not selected.model:
            return selected
        info = self.pi_models if kind == "builtin" else self.settings.inventory[kind].get()
        resolved = info.resolve(selected)
        if resolved is None:
            raise fault("CAPABILITY_UNSUPPORTED", "Refresh the selected model and reasoning level",
                        details={"reason": "executor_model", "executor": kind})
        return resolved

    def record_attempt(self, session: AgentSession, completion: AgentTaskCompletion) -> None:
        """Only update the binding that ran, never the current preferences."""
        kind, reference = session_executor(session)
        if kind == "builtin":
            binding = self.quota.builtin(session.profile_id, session.executor_model or session.model_ref)
            self.quota.observe(binding, completion)
            return
        if not reference:
            return
        self.quota.observe((reference, session.executor_model or ""), completion)
        if completion.status == "succeeded":
            status = "succeeded"
        elif completion.error and completion.error.code == "AUTH_REQUIRED":
            status = "auth_required"
        else:
            return
        self.last_attempt[reference] = (status, datetime.now(timezone.utc).isoformat())

    def enabled(self, kind: str) -> bool:
        settings = getattr(getattr(self.config_manager, "config", None), "system_config", None)
        return kind not in (getattr(settings, "agent_disabled_executors", None) or ())

    def bind(self, kind: str) -> Installation:
        if kind not in EXTERNAL_AGENTS:
            raise fault("CAPABILITY_UNSUPPORTED", "No task adapter for this executor")
        if not self.enabled(kind):
            raise fault("BACKEND_UNAVAILABLE", f"Executor {kind} is disabled",
                        details={"reason": "executor_disabled", "executor": kind})
        status, path = _detect(kind)
        if path is None:
            message = "is not installed" if status == "missing" else "could not be checked"
            raise fault("BACKEND_UNAVAILABLE", f"Executor {kind} {message}",
                        details={"reason": "executor_unavailable", "executor": kind, "status": status})
        return Installation(kind, path, installation_ref(kind, path))

    def resolve(self, session: AgentSession) -> Installation | None:
        kind, reference = session_executor(session)
        if kind == "builtin":
            if reference or session.model_ref.startswith("external:") or session.model_ref == PROVIDER_DEFAULT:
                raise fault("SESSION_BACKEND_MISMATCH", "Invalid built-in session binding")
            if self.builtin_error:
                raise AgentRequestError(self.builtin_error)
            return None
        program = self.bind(kind)
        if reference != program.reference or session.model_ref not in (reference, PROVIDER_DEFAULT):
            raise fault("SESSION_BACKEND_MISMATCH", f"Installation changed for {kind}")
        return program

    def builtin_config(self, backend: AgentBackendConfig, interrupted: Callable) -> AgentBackendConfig:
        self.runtime_state, self.runtime_error = "preparing", None
        self.runtime_path = None
        try:
            path = self.prepare_runtime(interrupted)
        except Exception as exc:
            if interrupted():
                self.runtime_state = "deferred"
                raise fault("BACKEND_UNAVAILABLE", "Pi preparation was cancelled") from exc
            self.runtime_state = "unavailable"
            self.runtime_error = exc.error if isinstance(exc, AgentRequestError) else AgentError(
                code="BACKEND_UNAVAILABLE", message="Could not prepare the Pi runtime", retryable=True
            )
            raise AgentRequestError(self.runtime_error) from exc
        finally:
            self.runtime_checked_at = datetime.now(timezone.utc).isoformat()
        self.runtime_path = str(path)
        self.runtime_state = "verified"
        return backend.model_copy(update={"runtime_ref": str(path)})

    def inventory(self) -> list[dict]:
        error = self.builtin_error or self.runtime_error
        rows = [{
            "id": "builtin", "name": "Pi Coding Agent", "adapter": True, "enabled": True,
            "installation": self.runtime_state, "authSource": "model_config",
            "executable": self.runtime_path, "checkedAt": self.runtime_checked_at,
            "authentication": "unknown", "error": error.to_wire() if error else None,
            "appTools": True, "nativePermissionScope": "each_native_tool",
            "configured": self.builtin_error is None,
            "capabilities": executor_capabilities("builtin").to_wire(),
        }]
        for kind, spec in PROGRAMS.items():
            status, path = _detect(kind)
            adapter = kind in EXTERNAL_AGENTS
            observed = self.last_attempt.get(installation_ref(kind, path)) if path else None
            rows.append({
                "id": kind, "name": spec.name, "adapter": adapter,
                "enabled": self.enabled(kind), "installation": status,
                "checkedAt": datetime.now(timezone.utc).isoformat(),
                "executable": str(path) if path else None,
                "authSource": "program",
                "authentication": "required" if observed and observed[0] == "auth_required" else "unknown",
                "lastObserved": observed[0] if observed else None,
                "lastObservedAt": observed[1] if observed else None,
                "appTools": False, "nativePermissionScope": spec.gate,
                "capabilities": executor_capabilities(kind).to_wire() if adapter else None,
            })
        return rows
