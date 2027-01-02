"""Resolve Pi runtime and model references from existing Shinsekai configuration.

Each Agent profile may name an LLM feature slot (``agent_main`` / ``agent_quick``).
A configured, complete slot supplies that profile's provider, model, URL and key;
otherwise the profile falls back to the main chat model. All resolved models go
into one worker-level model table; a session snapshots one ``model_ref`` from it.

The model definition and the credential are bound separately: ``model_ref``
names provider, endpoint, model and parameters only, while the key comes from
the profile's credential slot (the main chat model or its feature slot). The
worker gets one variable per slot, so two slots with the same model but
different keys never share one. Change detection compares process-local
fingerprints, never the keys themselves.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import threading
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable, Mapping
from urllib.parse import urlsplit

from ai.llm.claude_url import normalize_claude_base_url_for_sdk
from config.providers.llm_features import (
    api_config_of,
    feature_follows_main,
    resolve_feature_llm_factory_kwargs,
)
from application.agent.executor_registry import ExecutorRegistry
from core.agent.ipc import fault
from core.agent.pi_runtime import PiRuntime, PiRuntimeManager, PI_VERSION
from core.paths import project_root, resource_path
from application.agent.skills import bundled_skill_paths
from sdk.agent import AgentBackendConfig, AgentError, AgentRequestError
from sdk.logging import get_logger

_logger = get_logger(__name__)

_COMPATIBLE_PROVIDERS = {"ChatGPT", "Deepseek", "Gemini", "豆包", "通义千问", "Ollama"}
_GOOGLE_API_HOST = "generativelanguage.googleapis.com"
_OPENAI_API_HOST = "api.openai.com"
# A job often writes a whole file in one tool call, which counts as output.
_DEFAULT_OUTPUT_TOKENS = {"Deepseek": 16384, "Gemini": 32768}
PRIMARY_KEY_ENV = "SHINSEKAI_PI_API_KEY"
# Profile -> LLM feature slot. ``basic`` (the assistant drawer) keeps the main chat model.
PROFILE_FEATURES: dict[str, str | None] = {
    "basic": None,
    "deep": "agent_main",
    "quick": "agent_quick",
}


# Fingerprints are only compared inside this process; the salt keeps them
# useless for guessing a key from a log or a dump.
_FINGERPRINT_SALT = secrets.token_bytes(32)


@dataclass(frozen=True)
class PiModelBinding:
    reference: str
    provider: str
    model: dict
    api_key: str = field(repr=False)
    feature: str | None = None
    """Set when the binding came from the feature's own secondary model."""
    credential_slot: str = "main"
    """Where the key is configured: ``main`` or ``feature:<feature>``."""


def credential_fingerprint(binding: PiModelBinding) -> str:
    """Process-local digest of a binding's credential, without the key itself."""
    message = f"{binding.credential_slot}\0{binding.api_key}".encode("utf-8")
    return hmac.new(_FINGERPRINT_SALT, message, hashlib.sha256).hexdigest()


def _feature_credentials(config_manager, feature: str | None):
    """``(provider, model, url, key)`` of a configured, complete feature slot, else ``None``."""
    if feature is None:
        return None
    api_config = api_config_of(config_manager)
    if api_config is None or feature_follows_main(api_config, feature):
        return None
    kwargs = resolve_feature_llm_factory_kwargs(config_manager, feature)
    if kwargs is None:
        return None  # Incomplete slot: the main chat model serves the profile.
    return (
        kwargs.get("llm_provider"),
        kwargs.get("model"),
        kwargs.get("base_url"),
        kwargs.get("api_key"),
    )


def resolve_pi_model(
    config_manager, *, provider: str | None = None, feature: str | None = None
) -> PiModelBinding:
    """Resolve the Pi model of ``feature`` (falling back to the main chat model).

    ``provider`` pins the main-model fallback to one provider's saved entry, so a
    running worker survives the user switching the main chat provider.
    """
    credentials = _feature_credentials(config_manager, feature) if provider is None else None
    if credentials is not None:
        provider, model_id, base_url, api_key = credentials
    elif provider is None:
        provider, model_id, base_url, api_key = config_manager.get_llm_api_config()
    else:
        base_url, model_id, api_key = config_manager.update_llm_info(provider)
    binding_feature = feature if credentials is not None else None
    provider, model_id, base_url = (
        str(value or "").strip() for value in (provider, model_id, base_url)
    )
    if provider == "Claude":
        api = "anthropic-messages"
        base_url = normalize_claude_base_url_for_sdk(base_url)
    elif provider in _COMPATIBLE_PROVIDERS:
        api = "openai-completions"
    else:
        raise fault(
            "CAPABILITY_UNSUPPORTED", "Configured LLM provider has no Pi API mapping"
        )
    url = urlsplit(base_url)
    if (
        not model_id
        or url.scheme not in ("http", "https")
        or not url.hostname
        or url.username
        or url.password
        or url.query
        or url.fragment
    ):
        raise fault(
            "INVALID_REQUEST", "Configure a model and a plain LLM API base URL first"
        )
    if api == "openai-completions" and url.hostname == _GOOGLE_API_HOST:
        # Google's own API: its OpenAI-compatible endpoint wants each tool call's thought
        # signature back, which Pi only keeps on the native one.
        api = "google-generative-ai"
        base_url = base_url.rstrip("/").removesuffix("/openai")
    api_key = str(api_key or "").strip()
    if not api_key and provider == "Ollama":
        api_key = "ollama"
    if not api_key:
        raise fault("AUTH_REQUIRED", "Configure the LLM provider API key first")
    context_window = max(
        4096, int(config_manager.config.api_config.max_context_tokens or 32768)
    )
    extra_configs = getattr(config_manager.config.api_config, "llm_extra_configs", {}) or {}
    extra = extra_configs.get(provider, {}) or {}
    default_output = min(_DEFAULT_OUTPUT_TOKENS.get(provider, 4096), context_window // 4)
    max_tokens = extra.get("max_completion_tokens", extra.get("max_tokens", default_output))
    if type(max_tokens) is not int or max_tokens <= 0 or max_tokens > context_window:
        raise fault(
            "INVALID_REQUEST",
            "Pi output token limit must be a positive integer within the context window",
        )
    model = {
        "id": model_id,
        "baseUrl": base_url,
        "api": api,
        "contextWindow": context_window,
        "maxTokens": max_tokens,
        "reasoning": False,
        "input": ["text"],
        "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0},
    }
    if provider == "Deepseek":
        # reasoning describes capability; disabling it prevents Pi from sending
        # thinking.type=disabled, leaving DeepSeek's provider default enabled.
        thinking_enabled = extra.get("thinking_enabled", False)
        if type(thinking_enabled) is not bool:
            raise fault("INVALID_REQUEST", "DeepSeek thinking_enabled must be a boolean")
        effort = str(extra.get("reasoning_effort") or "high").strip().lower()
        model.update(
            reasoning=True,
            thinkingLevel=(
                ("xhigh" if effort == "max" else "high") if thinking_enabled else "off"
            ),
            thinkingLevelMap={"high": "high", "xhigh": "max"},
            compat={
                "thinkingFormat": "deepseek",
                "supportsReasoningEffort": True,
                "requiresReasoningContentOnAssistantMessages": True,
            },
        )
    fingerprint = hashlib.sha256(
        json.dumps([provider, model], sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()[:24]
    if api == "openai-completions" and url.hostname != _OPENAI_API_HOST:
        # Pi sends ``store`` to every endpoint it does not know, and some refuse the whole request
        # over it. Added after the fingerprint: sessions begun without it keep their model.
        model["compat"] = {**model.get("compat", {}), "supportsStore": False}
    return PiModelBinding(
        "config:llm:" + fingerprint,
        provider,
        model,
        api_key,
        binding_feature,
        "feature:" + binding_feature if binding_feature else "main",
    )


def resolve_profile_models(config_manager) -> dict[str, PiModelBinding]:
    """Resolve every Agent profile's model; profiles may share one binding.

    A feature slot Pi cannot use (for example a provider without a Pi API
    mapping) is served by the main chat model, like an incomplete slot.
    """
    main = resolve_pi_model(config_manager)
    bindings = {}
    for profile, feature in PROFILE_FEATURES.items():
        try:
            bindings[profile] = (
                resolve_pi_model(config_manager, feature=feature) if feature else main
            )
        except AgentRequestError as exc:
            _logger.warning(
                "Agent model slot is unusable by Pi; using the main chat model",
                extra={"event": "agent.model_slot.fallback", "feature": feature, "code": exc.error.code},
            )
            bindings[profile] = main
    return bindings


def _refresh(config_manager, binding: PiModelBinding) -> PiModelBinding:
    if binding.feature is not None:
        return resolve_pi_model(config_manager, feature=binding.feature)
    return resolve_pi_model(config_manager, provider=binding.provider)


def _basic_first(bindings: Mapping[str, PiModelBinding]):
    return sorted(bindings.items(), key=lambda item: item[0] != "basic")


def credential_environments(bindings: Mapping[str, PiModelBinding]) -> dict[str, str]:
    """Map each profile to the worker variable holding its own slot's key.

    One variable per credential slot; the ``basic`` profile's slot keeps the
    historical ``SHINSEKAI_PI_API_KEY``.
    """
    slots: dict[str, str] = {}
    names: dict[str, str] = {}
    for profile, binding in _basic_first(bindings):
        if binding.credential_slot not in slots:
            slots[binding.credential_slot] = (
                PRIMARY_KEY_ENV if not slots else f"{PRIMARY_KEY_ENV}_{len(slots)}"
            )
        names[profile] = slots[binding.credential_slot]
    return names


def model_key_environments(bindings: Mapping[str, PiModelBinding]) -> dict[str, str]:
    """Model reference -> variable of the first profile using it (``basic`` first).

    Only a fallback for sessions whose profile has no entry of its own.
    """
    profiles = credential_environments(bindings)
    names: dict[str, str] = {}
    for profile, binding in _basic_first(bindings):
        names.setdefault(binding.reference, profiles[profile])
    return names


def _default_policies() -> dict[str, list[Path]]:
    """Base policy for every profile; executor profiles append their own rules."""
    base = resource_path("assets/agent/system-policy.md")
    return {
        "agent:default": [base],
        "agent:quick": [base, resource_path("assets/agent/policy-quick.md")],
        "agent:deep": [base, resource_path("assets/agent/policy-deep.md")],
        "agent:external": [resource_path("assets/agent/policy-external.md")],
    }


def _policy_files(value) -> str | list[str]:
    """One policy file, or an ordered list the adapter joins into one policy."""
    if isinstance(value, (list, tuple)):
        return [str(Path(item).resolve()) for item in value]
    return str(Path(value).resolve())


@dataclass(frozen=True)
class PiAgentSetup:
    backend: AgentBackendConfig
    model_ref: str | None
    worker_environment: Callable[[], Mapping[str, str]] = field(repr=False)
    registry: ExecutorRegistry | None = None
    model_refs: Mapping[str, str] = field(default_factory=dict)
    """Profile id -> model reference; ``model_ref`` is the ``basic`` profile's."""
    credential_slots: Mapping[str, str] = field(default_factory=dict)
    """Profile id -> credential slot; a different slot needs a new setup."""
    credentials_stale: Callable[[], bool] = field(default=lambda: False, repr=False)
    """Whether a key changed since the running worker received its environment."""


def prepare_pi_agent(
    config_manager,
    *,
    root: str | Path | None = None,
    runtime: PiRuntime | None = None,
    defer_runtime: bool = False,
    update_task: Callable[..., None] = lambda **_: None,
    is_interrupted: Callable[[], bool] = lambda: False,
    policy_paths: Mapping[str, str | Path | list] | None = None,
    skill_paths: Mapping[str, str | Path] | None = None,
) -> PiAgentSetup:
    bindings = resolve_profile_models(config_manager)
    binding = bindings["basic"]
    profile_envs = credential_environments(bindings)
    key_envs = model_key_environments(bindings)
    root = Path(root or project_root() / "data" / "agent").resolve()
    if not defer_runtime and runtime is None:
        runtime = PiRuntimeManager(root / "runtimes" / "pi").ensure(
            update_task=update_task, is_interrupted=is_interrupted
        )
    if runtime is not None and runtime.version != PI_VERSION:
        raise fault(
            "CAPABILITY_UNSUPPORTED",
            "Pi runtime version is not supported by this adapter",
        )

    handed: dict[str, str] = {}  # Profile -> fingerprint the worker received.
    handed_lock = threading.Lock()

    def current_bindings() -> dict[str, PiModelBinding]:
        current = {}
        for profile, pinned in bindings.items():
            fresh = _refresh(config_manager, pinned)
            if (fresh.reference, fresh.credential_slot) != (
                pinned.reference,
                pinned.credential_slot,
            ):
                raise fault(
                    "SESSION_BACKEND_MISMATCH",
                    "LLM model configuration changed; create a new Pi service",
                )
            current[profile] = fresh
        return current

    def environment():
        current = current_bindings()
        with handed_lock:
            handed.clear()
            handed.update(
                {profile: credential_fingerprint(item) for profile, item in current.items()}
            )
        return {profile_envs[profile]: item.api_key for profile, item in current.items()}

    def credentials_stale() -> bool:
        with handed_lock:
            given = dict(handed)
        if not given:
            return False  # No worker has its keys yet; it reads them when it starts.
        try:
            current = current_bindings()
        except AgentRequestError:
            return True
        return any(
            credential_fingerprint(current[profile]) != fingerprint
            for profile, fingerprint in given.items()
        )

    return PiAgentSetup(
        backend=AgentBackendConfig(
            backend_id="pi",
            backend_version="1",
            runtime_ref=str(runtime.executable.resolve()) if runtime else None,
            state_ref=str(root / "pi-sessions"),
            credential_ref="config:llm:" + binding.provider,
            options={
                "piVersion": PI_VERSION,
                "skillLoading": "native",
                "models": {item.reference: item.model for item in bindings.values()},
                "modelKeys": dict(key_envs),
                "profileKeys": dict(profile_envs),
                "profileModels": {
                    profile: item.reference for profile, item in bindings.items()
                },
                "policies": {
                    key: _policy_files(value)
                    for key, value in (policy_paths or _default_policies()).items()
                },
                "skills": {
                    key: str(Path(value).resolve())
                    for key, value in (
                        bundled_skill_paths() if skill_paths is None else skill_paths
                    ).items()
                },
            },
        ),
        model_ref=binding.reference,
        worker_environment=environment,
        model_refs={profile: item.reference for profile, item in bindings.items()},
        credential_slots={
            profile: item.credential_slot for profile, item in bindings.items()
        },
        credentials_stale=credentials_stale,
    )


def prepare_executors(config_manager, *, root, update_task, is_interrupted) -> PiAgentSetup:
    """Prepare the dispatcher without downloading or launching any program."""
    root = Path(root).resolve()

    def ensure(cancelled):
        try:
            runtime = PiRuntimeManager(root / "runtimes" / "pi").ensure(
                update_task=update_task, is_interrupted=lambda: is_interrupted() or cancelled()
            )
        finally:
            # The dispatcher is ready even when Pi fails or a cached install returns early.
            update_task(phase="ready", progress=1.0)
        if runtime.version != PI_VERSION:
            raise fault("CAPABILITY_UNSUPPORTED", "Unsupported Pi runtime version")
        return runtime.executable.resolve()

    try:
        setup = prepare_pi_agent(config_manager, root=root, defer_runtime=True)
    except Exception as exc:
        error = exc.error if isinstance(exc, AgentRequestError) else AgentError(
            code="BACKEND_UNAVAILABLE", message="Could not read the built-in model configuration"
        )
        return PiAgentSetup(
            backend=AgentBackendConfig(
                backend_id="pi", backend_version="1", state_ref=str(root / "pi-sessions"),
                options={"policies": {"agent:external": _policy_files(_default_policies()["agent:external"])}},
            ),
            model_ref=None,
            worker_environment=lambda: {},
            registry=ExecutorRegistry(config_manager, ensure, error),
        )
    return replace(setup, registry=ExecutorRegistry(config_manager, ensure))
