from pathlib import Path
from types import SimpleNamespace

import pytest

from application.agent.pi_configuration import prepare_pi_agent, resolve_pi_model
from application.agent.skills import bundled_skill_paths
from core.agent.pi_runtime import PiRuntime
from sdk.agent import AgentRequestError


class ModelConfig:
    def __init__(
        self,
        provider="ChatGPT",
        *,
        key="test-private-key",
        model="test-model",
        url="https://example.com/v1"
    ):
        self.provider, self.key, self.model, self.url = provider, key, model, url
        self.config = SimpleNamespace(
            api_config=SimpleNamespace(max_context_tokens=8192)
        )

    def get_llm_api_config(self):
        return self.provider, self.model, self.url, self.key

    def update_llm_info(self, provider):
        assert provider == self.provider
        return self.url, self.model, self.key


@pytest.mark.parametrize(
    "provider", ["ChatGPT", "Deepseek", "Gemini", "豆包", "通义千问", "Ollama"]
)
def test_existing_compatible_provider_configuration(provider):
    binding = resolve_pi_model(ModelConfig(provider))
    assert binding.model["api"] == "openai-completions"
    assert binding.model["id"] == "test-model"
    assert binding.model["baseUrl"] == "https://example.com/v1"
    assert "test-private-key" not in repr(binding)


@pytest.mark.parametrize("suffix", ["", "/openai", "/openai/"])
def test_googles_own_endpoint_uses_its_native_api(suffix):
    host = "https://generativelanguage.googleapis.com/v1beta"
    binding = resolve_pi_model(ModelConfig("Gemini", url=host + suffix))

    assert binding.model["api"] == "google-generative-ai"
    assert binding.model["baseUrl"] == host
    assert "compat" not in binding.model


@pytest.mark.parametrize("provider", ["ChatGPT", "Deepseek", "Gemini", "豆包", "通义千问", "Ollama"])
def test_only_openai_itself_is_sent_the_store_field(provider):
    assert resolve_pi_model(ModelConfig(provider)).model["compat"]["supportsStore"] is False
    assert "compat" not in resolve_pi_model(ModelConfig(url="https://api.openai.com/v1")).model


def test_gemini_may_write_a_whole_file_in_one_call():
    config = ModelConfig("Gemini")
    config.config.api_config.max_context_tokens = 1_000_000
    assert resolve_pi_model(config).model["maxTokens"] == 32768
    config.config.api_config.max_context_tokens = 128_000
    assert resolve_pi_model(config).model["maxTokens"] == 32_000


def test_claude_uses_existing_url_normalizer():
    binding = resolve_pi_model(
        ModelConfig("Claude", url="https://example.com/v1/messages")
    )
    assert binding.model["baseUrl"] == "https://example.com"
    assert binding.model["api"] == "anthropic-messages"


def test_ollama_reuses_keyless_local_configuration():
    assert resolve_pi_model(ModelConfig("Ollama", key="")).api_key == "ollama"


@pytest.mark.parametrize("enabled,effort,level", [(False, "high", "off"), (True, "high", "high"), (True, "max", "xhigh")])
def test_deepseek_preserves_thinking_setting_and_allows_longer_output(enabled, effort, level):
    config = ModelConfig("Deepseek")
    config.config.api_config.max_context_tokens = 128000
    config.config.api_config.llm_extra_configs = {
        "Deepseek": {"thinking_enabled": enabled, "reasoning_effort": effort}
    }
    binding = resolve_pi_model(config)
    assert binding.model["reasoning"] is True
    assert binding.model["thinkingLevel"] == level
    assert binding.model["compat"]["thinkingFormat"] == "deepseek"
    assert binding.model["maxTokens"] == 16384
    config.config.api_config.llm_extra_configs["Deepseek"]["thinking_enabled"] = not enabled
    assert resolve_pi_model(config).reference != binding.reference


@pytest.mark.parametrize("field", ["max_tokens", "max_completion_tokens"])
def test_pi_respects_explicit_output_limit(field):
    config = ModelConfig()
    config.config.api_config.llm_extra_configs = {"ChatGPT": {field: 6000}}
    assert resolve_pi_model(config).model["maxTokens"] == 6000


@pytest.mark.parametrize("limit", [True, 0, -1, "4096", 8193])
def test_pi_rejects_invalid_output_limit(limit):
    config = ModelConfig()
    config.config.api_config.llm_extra_configs = {"ChatGPT": {"max_tokens": limit}}
    with pytest.raises(AgentRequestError) as error:
        resolve_pi_model(config)
    assert error.value.error.code == "INVALID_REQUEST"


@pytest.mark.parametrize(
    "change,code",
    [
        ({"key": ""}, "AUTH_REQUIRED"),
        ({"provider": "plugin-native"}, "CAPABILITY_UNSUPPORTED"),
        ({"url": "https://example.com/v1?key=secret"}, "INVALID_REQUEST"),
    ],
)
def test_bad_existing_configuration_is_portable(change, code):
    with pytest.raises(AgentRequestError) as error:
        resolve_pi_model(ModelConfig(**change))
    assert error.value.error.code == code


def test_credentials_rotate_without_entering_backend_dto(tmp_path):
    config = ModelConfig()
    setup = prepare_pi_agent(
        config, root=tmp_path, runtime=PiRuntime(tmp_path / "pi.exe")
    )
    assert "test-private-key" not in setup.backend.model_dump_json()
    assert "test-private-key" not in repr(setup)
    assert setup.worker_environment() == {"SHINSEKAI_PI_API_KEY": "test-private-key"}
    config.key = "rotated-key"
    assert setup.worker_environment()["SHINSEKAI_PI_API_KEY"] == "rotated-key"
    config.model = "changed-model"
    with pytest.raises(AgentRequestError) as error:
        setup.worker_environment()
    assert error.value.error.code == "SESSION_BACKEND_MISMATCH"


def test_runtime_setup_reuses_installer(monkeypatch, tmp_path):
    import application.agent.pi_configuration as module

    calls = []

    class Installer:
        def __init__(self, root):
            calls.append(root)

        def ensure(self, **kwargs):
            return PiRuntime(tmp_path / "pi.exe")

    monkeypatch.setattr(module, "PiRuntimeManager", Installer)
    setup = prepare_pi_agent(ModelConfig(), root=tmp_path)
    assert calls == [tmp_path / "runtimes" / "pi"]
    assert setup.backend.backend_id == "pi"
    assert setup.backend.options["skills"] == bundled_skill_paths()
    assert setup.backend.options["skillLoading"] == "native"


def test_explicit_empty_skill_mapping_disables_bundled_defaults(tmp_path):
    setup = prepare_pi_agent(
        ModelConfig(),
        root=tmp_path,
        runtime=PiRuntime(tmp_path / "pi.exe"),
        skill_paths={},
    )
    assert setup.backend.options["skills"] == {}


def test_installed_agents_are_independent_of_pi_models(monkeypatch, tmp_path):
    import application.agent.executor_registry as module
    from application.agent.pi_configuration import prepare_executors

    programs = {"claude": tmp_path / "claude.exe", "codex": tmp_path / "codex.exe"}
    for path in programs.values():
        path.touch()
    monkeypatch.setattr(module, "find_external_agent", programs.get)
    setup = prepare_executors(ModelConfig(), root=tmp_path, update_task=lambda **_: None,
                              is_interrupted=lambda: False)
    assert set(setup.model_refs) == {"basic", "quick", "deep"}
    assert setup.backend.runtime_ref is None
    assert all("executor" not in model for model in setup.backend.options["models"].values())
    assert setup.registry.bind("claude").executable == programs["claude"]
    assert setup.registry.bind("codex").executable == programs["codex"]
    assert "agent:external" in setup.backend.options["policies"]
    assert "test-private-key" not in setup.backend.model_dump_json()
    assert setup.worker_environment() == {"SHINSEKAI_PI_API_KEY": "test-private-key"}
