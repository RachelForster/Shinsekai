"""Per-feature model routing and the Flex saving mode."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.llm.adapters.openai import OpenAIAdapter
from application.chat.runtime.feature_llm_adapters import (
    bind_feature_llm_adapters,
    create_feature_llm_adapter,
    turn_llm_adapter,
)
from config.models import ApiConfig
from config.models.llm_routing import LLM_FEATURE_IDS, llm_route_model_field, llm_route_provider_field
from config.providers.llm_features import (
    feature_uses_dedicated_llm,
    resolve_feature_llm_factory_kwargs,
)
from sdk.messages import PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


def _config(**overrides) -> ApiConfig:
    values = {
        "llm_api_key": {"Deepseek": "ds-key", "ChatGPT": "oa-key"},
        "llm_model": {"Deepseek": "deepseek-chat", "ChatGPT": "gpt-5-mini"},
        "llm_provider": "Deepseek",
        **overrides,
    }
    return ApiConfig(**values)


def test_every_feature_has_flat_route_fields() -> None:
    for feature in LLM_FEATURE_IDS:
        assert llm_route_provider_field(feature) in ApiConfig.model_fields
        assert llm_route_model_field(feature) in ApiConfig.model_fields


def test_unrouted_feature_follows_the_main_chat_model() -> None:
    config = _config()

    assert not feature_uses_dedicated_llm(config, "memory")
    assert resolve_feature_llm_factory_kwargs(config, "memory") == {
        "api_key": "ds-key",
        "base_url": "https://api.deepseek.com/v1",
        "llm_provider": "Deepseek",
        "model": "deepseek-chat",
    }


def test_routed_feature_uses_its_provider_credentials_and_model() -> None:
    config = _config(llm_route_compact_provider="ChatGPT", llm_route_compact_model="gpt-5-nano")

    kwargs = resolve_feature_llm_factory_kwargs(config, "compact")

    assert feature_uses_dedicated_llm(config, "compact")
    assert kwargs["llm_provider"] == "ChatGPT"
    assert kwargs["api_key"] == "oa-key"
    assert kwargs["model"] == "gpt-5-nano"
    assert "service_tier" not in kwargs


def test_model_only_override_keeps_the_main_provider() -> None:
    config = _config(llm_route_proactive_model="deepseek-reasoner")

    kwargs = resolve_feature_llm_factory_kwargs(config, "proactive")

    assert (kwargs["llm_provider"], kwargs["model"], kwargs["api_key"]) == ("Deepseek", "deepseek-reasoner", "ds-key")


def test_route_to_provider_without_key_is_incomplete() -> None:
    config = _config(llm_route_memory_provider="Claude")

    assert resolve_feature_llm_factory_kwargs(config, "memory") is None
    assert create_feature_llm_adapter(config, "memory", factory=MagicMock()) is None


def test_flex_mode_applies_only_to_background_features_on_supported_providers() -> None:
    config = _config(llm_flex_mode=True, llm_route_memory_provider="ChatGPT", llm_route_proactive_provider="ChatGPT")

    assert resolve_feature_llm_factory_kwargs(config, "memory")["service_tier"] == "flex"
    # Interactive proactive turns never wait in the Flex queue.
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "proactive")
    # Deepseek does not support Flex, so the main-model compaction ignores it.
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "compact")
    assert not feature_uses_dedicated_llm(config, "compact")


def test_flex_on_main_openai_model_gives_background_features_a_dedicated_adapter() -> None:
    config = _config(llm_flex_mode=True, llm_provider="ChatGPT")

    assert feature_uses_dedicated_llm(config, "perception")
    assert resolve_feature_llm_factory_kwargs(config, "perception")["service_tier"] == "flex"


def test_mock_configs_never_trigger_routing() -> None:
    assert not feature_uses_dedicated_llm(MagicMock(), "compact")


class _Completions:
    def __init__(self, failures: int) -> None:
        self.calls: list[dict] = []
        self.failures = failures

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if len(self.calls) <= self.failures:
            raise RuntimeError("service_tier unsupported")
        return SimpleNamespace(choices=[])


@pytest.mark.parametrize("failures, expected_tiers", [(0, ["flex"]), (1, ["flex", None])])
def test_openai_adapter_sends_flex_tier_and_falls_back(failures, expected_tiers) -> None:
    adapter = OpenAIAdapter(api_key="sk", model="gpt-5-mini", service_tier="flex")
    completions = _Completions(failures)
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    assert adapter.chat([{"role": "user", "content": "hi"}]) is not None
    assert [call.get("service_tier") for call in completions.calls] == expected_tiers


def test_openai_adapter_without_tier_sends_no_service_tier() -> None:
    adapter = OpenAIAdapter(api_key="sk", model="gpt-4o")
    completions = _Completions(0)
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    adapter.chat([{"role": "user", "content": "hi"}])

    assert "service_tier" not in completions.calls[0]


def test_bind_feature_adapters_routes_compaction_and_proactive_turns() -> None:
    config = SimpleNamespace(config=SimpleNamespace(api_config=_config(
        llm_route_compact_provider="ChatGPT",
        llm_route_proactive_model="deepseek-reasoner",
    )))
    factory = MagicMock()
    factory.create_adapter.side_effect = lambda **kwargs: SimpleNamespace(
        kwargs=kwargs, user_template="", set_user_template=lambda value: None
    )
    main_adapter = SimpleNamespace(user_template="T")
    manager = SimpleNamespace(llm_adapter=main_adapter, compact_manager=SimpleNamespace(llm_adapter=main_adapter))

    bind_feature_llm_adapters(config, manager, factory=factory)

    assert manager.compact_manager.llm_adapter.kwargs["llm_provider"] == "ChatGPT"
    proactive = manager.proactive_llm_adapter
    assert proactive.kwargs["model"] == "deepseek-reasoner"
    with turn_llm_adapter(manager, "user"):
        assert manager.llm_adapter is main_adapter
    with turn_llm_adapter(manager, PLUGIN_PROMPT_SOURCE):
        assert manager.llm_adapter is proactive
    assert manager.llm_adapter is main_adapter
