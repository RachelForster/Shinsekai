"""Resolve Pi runtime and model references from existing Shinsekai configuration."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Mapping
from urllib.parse import urlsplit

from ai.llm.claude_url import normalize_claude_base_url_for_sdk
from core.agent.ipc import fault
from core.agent.pi_runtime import PiRuntime, PiRuntimeManager, PI_VERSION
from core.paths import project_root, resource_path
from application.agent.skills import bundled_skill_paths
from sdk.agent import AgentBackendConfig

_COMPATIBLE_PROVIDERS = {"ChatGPT", "Deepseek", "Gemini", "豆包", "通义千问", "Ollama"}
_GOOGLE_API_HOST = "generativelanguage.googleapis.com"
_OPENAI_API_HOST = "api.openai.com"
# A job often writes a whole file in one tool call, which counts as output.
_DEFAULT_OUTPUT_TOKENS = {"Deepseek": 16384, "Gemini": 32768}


@dataclass(frozen=True)
class PiModelBinding:
    reference: str
    provider: str
    model: dict
    api_key: str = field(repr=False)


def resolve_pi_model(config_manager, *, provider: str | None = None) -> PiModelBinding:
    if provider is None:
        provider, model_id, base_url, api_key = config_manager.get_llm_api_config()
    else:
        base_url, model_id, api_key = config_manager.update_llm_info(provider)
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
    return PiModelBinding("config:llm:" + fingerprint, provider, model, api_key)


@dataclass(frozen=True)
class PiAgentSetup:
    backend: AgentBackendConfig
    model_ref: str
    worker_environment: Callable[[], Mapping[str, str]] = field(repr=False)


def prepare_pi_agent(
    config_manager,
    *,
    root: str | Path | None = None,
    runtime: PiRuntime | None = None,
    update_task: Callable[..., None] = lambda **_: None,
    is_interrupted: Callable[[], bool] = lambda: False,
    policy_paths: Mapping[str, str | Path] | None = None,
    skill_paths: Mapping[str, str | Path] | None = None,
) -> PiAgentSetup:
    binding = resolve_pi_model(config_manager)
    root = Path(root or project_root() / "data" / "agent").resolve()
    runtime = runtime or PiRuntimeManager(root / "runtimes" / "pi").ensure(
        update_task=update_task, is_interrupted=is_interrupted
    )
    if runtime.version != PI_VERSION:
        raise fault(
            "CAPABILITY_UNSUPPORTED",
            "Pi runtime version is not supported by this adapter",
        )

    def environment():
        current = resolve_pi_model(config_manager, provider=binding.provider)
        if current.reference != binding.reference:
            raise fault(
                "SESSION_BACKEND_MISMATCH",
                "LLM model configuration changed; create a new Pi service",
            )
        return {"SHINSEKAI_PI_API_KEY": current.api_key}

    return PiAgentSetup(
        backend=AgentBackendConfig(
            backend_id="pi",
            backend_version="1",
            runtime_ref=str(runtime.executable.resolve()),
            state_ref=str(root / "pi-sessions"),
            credential_ref="config:llm:" + binding.provider,
            options={
                "piVersion": PI_VERSION,
                "skillLoading": "native",
                "models": {binding.reference: binding.model},
                "policies": {
                    key: str(Path(value).resolve())
                    for key, value in (
                        policy_paths
                        or {
                            "agent:default": resource_path(
                                "assets/agent/system-policy.md"
                            )
                        }
                    ).items()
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
    )
