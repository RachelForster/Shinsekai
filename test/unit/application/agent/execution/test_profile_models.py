"""Executor profiles resolve their own LLM slot and fall back to the main chat model."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.agent.pi_configuration import (
    PRIMARY_KEY_ENV,
    prepare_pi_agent,
    resolve_pi_model,
    resolve_profile_models,
)
from config.models.llm_routing import LlmSecondaryModel
from core.agent.pi_runtime import PiRuntime
from sdk.agent import AgentRequestError


class RoutedConfig:
    """Main chat on ChatGPT; optional secondary models per feature."""

    def __init__(self, *secondary: LlmSecondaryModel):
        self.key = "main-key"
        self.config = SimpleNamespace(
            api_config=SimpleNamespace(
                max_context_tokens=8192,
                llm_provider="ChatGPT",
                llm_api_key={"ChatGPT": "main-key", "Deepseek": "deepseek-key"},
                llm_model={"ChatGPT": "main-model", "Deepseek": "deepseek-chat"},
                llm_base_url={
                    "ChatGPT": "https://example.com/v1",
                    "Deepseek": "https://deepseek.example/v1",
                },
                llm_secondary_models=list(secondary),
                llm_extra_configs={},
            )
        )

    def get_llm_api_config(self):
        return "ChatGPT", "main-model", "https://example.com/v1", self.key

    def update_llm_info(self, provider):
        assert provider == "ChatGPT"
        return "https://example.com/v1", "main-model", self.key


def _slot(feature: str, **values) -> LlmSecondaryModel:
    return LlmSecondaryModel(
        id=feature,
        provider="Deepseek",
        model=values.pop("model", "deepseek-chat"),
        api_key=values.pop("api_key", "slot-key"),
        base_url="https://deepseek.example/v1",
        features=[feature],
        **values,
    )


def test_unconfigured_slots_use_the_main_chat_model():
    config = RoutedConfig()
    main = resolve_pi_model(config)
    bindings = resolve_profile_models(config)
    assert {binding.reference for binding in bindings.values()} == {main.reference}
    assert resolve_pi_model(config, feature="agent_quick") == main


def test_configured_slot_serves_its_profile():
    config = RoutedConfig(_slot("agent_quick"))
    bindings = resolve_profile_models(config)
    assert bindings["quick"].model["id"] == "deepseek-chat"
    assert bindings["quick"].api_key == "slot-key"
    assert bindings["quick"].feature == "agent_quick"
    assert bindings["deep"].reference == bindings["basic"].reference


def test_incomplete_or_unusable_slot_falls_back(monkeypatch):
    incomplete = RoutedConfig(_slot("agent_main", model="", api_key=""))
    incomplete.config.api_config.llm_api_key = {"ChatGPT": "main-key"}
    incomplete.config.api_config.llm_model = {"ChatGPT": "main-model"}
    assert resolve_profile_models(incomplete)["deep"].model["id"] == "main-model"
    unusable = RoutedConfig(_slot("agent_main"))
    unusable.config.api_config.llm_secondary_models[0] = LlmSecondaryModel(
        id="x", provider="plugin-native", model="m", api_key="k", features=["agent_main"]
    )
    assert resolve_profile_models(unusable)["deep"].model["id"] == "main-model"


def test_setup_passes_one_key_per_distinct_model(tmp_path):
    config = RoutedConfig(_slot("agent_quick"))
    setup = prepare_pi_agent(config, root=tmp_path, runtime=PiRuntime(tmp_path / "pi.exe"))
    quick = setup.model_refs["quick"]
    assert setup.model_ref == setup.model_refs["basic"] == setup.model_refs["deep"]
    assert quick != setup.model_ref
    assert set(setup.backend.options["models"]) == {quick, setup.model_ref}
    keys = setup.backend.options["modelKeys"]
    assert keys[setup.model_ref] == PRIMARY_KEY_ENV
    environment = setup.worker_environment()
    assert environment == {PRIMARY_KEY_ENV: "main-key", keys[quick]: "slot-key"}
    assert "slot-key" not in setup.backend.model_dump_json()
    policies = setup.backend.options["policies"]
    assert len(policies["agent:quick"]) == 2 and len(policies["agent:deep"]) == 2


def test_changing_a_slot_model_invalidates_the_worker(tmp_path):
    config = RoutedConfig(_slot("agent_quick"))
    setup = prepare_pi_agent(config, root=tmp_path, runtime=PiRuntime(tmp_path / "pi.exe"))
    config.config.api_config.llm_secondary_models[0] = _slot("agent_quick", model="other")
    with pytest.raises(AgentRequestError) as error:
        setup.worker_environment()
    assert error.value.error.code == "SESSION_BACKEND_MISMATCH"


def _routed_setup(config, **kwargs):
    from types import SimpleNamespace as Setup

    from sdk.agent import AgentBackendConfig

    refs = {profile: item.reference for profile, item in resolve_profile_models(config).items()}
    return Setup(
        backend=AgentBackendConfig(backend_id="mock", backend_version="1"),
        model_ref=refs["basic"],
        model_refs=refs,
        worker_environment=lambda: {},
    )


def _wait(predicate, timeout=8):
    import time

    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.02)
    raise AssertionError("condition timed out")


def test_slot_change_blocks_only_work_queued_on_that_profile(tmp_path):
    from application.agent.runtime import UI_ORIGIN, AgentRuntime

    config = RoutedConfig(_slot("agent_quick"), _slot("agent_main", model="deep-model"))
    runtime = AgentRuntime(config, tmp_path, prepare=_routed_setup)
    try:
        runtime.start()
        _wait(lambda: runtime.snapshot()["status"] == "ready")
        runtime._service.queue_paused = True
        receipt = runtime.dispatch_task(UI_ORIGIN, effort="heavy", text="later", request_id="r1")
        with runtime.access() as client:
            task = client.get_task(receipt.task_id)
            session = {s.session_id: s for s in client.list_sessions().sessions}[task.session_id]
        assert (task.status.value, session.profile_id) == ("queued", "deep")
        assert session.model_ref == runtime._setup.model_refs["deep"]
        config.config.api_config.llm_secondary_models[0] = _slot("agent_quick", model="new")
        assert runtime.snapshot()["configurationChanged"] is True
        runtime.start()  # Only quick changed: queued deep work does not block.
        _wait(lambda: runtime.snapshot()["status"] == "ready" and not runtime.snapshot()["configurationChanged"])
        config.config.api_config.llm_secondary_models[1] = _slot("agent_main", model="newer")
        with pytest.raises(AgentRequestError) as error:
            runtime.start()
        assert error.value.error.code == "SESSION_BUSY"
    finally:
        runtime.close()


def _open_sessions(setup, tmp_path):
    """Which worker variable the Pi adapter gives each profile's session."""
    import asyncio

    from ai.agent.backends.pi import PiAgentBackend
    from sdk.agent import AgentSessionConfig

    backend = PiAgentBackend()
    backend.config = setup.backend
    variables = {}
    for profile in ("basic", "quick", "deep"):
        session = asyncio.run(
            backend.open_session(
                AgentSessionConfig(
                    session_id=f"as-{profile}",
                    backend_id="pi",
                    backend_version="1",
                    profile_id=profile,
                    model_ref=setup.model_refs[profile],
                    system_policy_ref=f"agent:{'default' if profile == 'basic' else profile}",
                )
            )
        )
        variables[profile] = session.key_env
    return variables


def test_same_model_with_different_keys_keeps_each_profile_key(tmp_path):
    config = RoutedConfig(
        _slot("agent_quick", api_key="quick-key"), _slot("agent_main", api_key="deep-key")
    )
    setup = prepare_pi_agent(config, root=tmp_path, runtime=PiRuntime(tmp_path / "pi.exe"))
    # One model definition (provider, endpoint, model, parameters) for both slots...
    assert setup.model_refs["quick"] == setup.model_refs["deep"]
    environment = setup.worker_environment()
    variables = _open_sessions(setup, tmp_path)
    # ...but each profile runs with the key configured for its own slot.
    assert {profile: environment[name] for profile, name in variables.items()} == {
        "basic": "main-key",
        "quick": "quick-key",
        "deep": "deep-key",
    }
    exposed = setup.backend.model_dump_json() + repr(setup)
    assert not any(key in exposed for key in ("main-key", "quick-key", "deep-key"))


def test_a_new_key_marks_the_running_worker_stale(tmp_path):
    config = RoutedConfig(_slot("agent_quick", api_key="quick-key"))
    setup = prepare_pi_agent(config, root=tmp_path, runtime=PiRuntime(tmp_path / "pi.exe"))
    assert setup.credentials_stale() is False  # No worker holds keys yet.
    setup.worker_environment()
    assert setup.credentials_stale() is False
    config.config.api_config.llm_secondary_models[0] = _slot("agent_quick", api_key="rotated-key")
    assert setup.credentials_stale() is True
    environment = setup.worker_environment()  # What a restarted worker receives.
    assert environment[setup.backend.options["profileKeys"]["quick"]] == "rotated-key"
    assert setup.credentials_stale() is False
    assert "rotated-key" not in repr(setup) + setup.backend.model_dump_json()


def test_same_model_on_a_new_slot_needs_a_new_setup(tmp_path):
    from application.agent.runtime import AgentRuntime

    def setup_with_slots(config, **kwargs):
        setup = _routed_setup(config)
        bindings = resolve_profile_models(config)
        setup.credential_slots = {profile: item.credential_slot for profile, item in bindings.items()}
        return setup

    config = RoutedConfig()
    runtime = AgentRuntime(config, tmp_path, prepare=setup_with_slots)
    try:
        runtime.start()
        _wait(lambda: runtime.snapshot()["status"] == "ready")
        # Quick gets its own key for exactly the main chat model: same model reference.
        config.config.api_config.llm_secondary_models.append(
            LlmSecondaryModel(
                id="agent_quick",
                provider="ChatGPT",
                model="main-model",
                api_key="own-key",
                base_url="https://example.com/v1",
                features=["agent_quick"],
            )
        )
        assert resolve_profile_models(config)["quick"].reference == runtime._setup.model_refs["quick"]
        assert runtime._changed_profiles() == {"quick"}
        assert runtime.snapshot()["configurationChanged"] is True
    finally:
        runtime.close()


def test_stale_keys_restart_the_idle_worker_before_the_next_task(tmp_path):
    from test.unit.application.agent.gate_support import Folders, make_service, start, terminal

    service = make_service(tmp_path, Folders(tmp_path))
    answers = iter([True])  # Keys change once, between the first and second task.
    service.credentials_stale = lambda: next(answers, False)
    service.start()
    try:
        workers = []
        for index in range(3):
            client, task_id = start(service, "deep", {}, request_id=f"keys-{index}")
            workers.append(terminal(client, task_id).result.data["workerPid"])
        assert workers[0] != workers[1] == workers[2]
    finally:
        service.close()
