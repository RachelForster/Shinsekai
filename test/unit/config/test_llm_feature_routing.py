"""Per-feature model slots and per-slot / main-chat Flex switches."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.runtime.feature_llm_adapters import (
    bind_feature_llm_adapters,
    create_feature_llm_adapter,
    turn_llm_adapter,
    with_main_service_tier,
)
from config.models import ApiConfig
from config.models.llm_routing import LLM_FEATURE_IDS, LLM_ROUTE_FIELD_SUFFIXES, llm_route_field
from config.providers.llm_features import (
    feature_uses_dedicated_llm,
    main_llm_service_tier,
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


def test_every_feature_has_its_own_flat_slot_fields() -> None:
    assert "llm_main_flex" in ApiConfig.model_fields
    for feature in LLM_FEATURE_IDS:
        for suffix in LLM_ROUTE_FIELD_SUFFIXES:
            assert llm_route_field(feature, suffix) in ApiConfig.model_fields


def test_slot_without_provider_follows_the_main_chat_model() -> None:
    config = _config(llm_route_memory_model="ignored-without-provider")

    assert not feature_uses_dedicated_llm(config, "memory")
    assert resolve_feature_llm_factory_kwargs(config, "memory") == {
        "api_key": "ds-key",
        "base_url": "https://api.deepseek.com/v1",
        "llm_provider": "Deepseek",
        "model": "deepseek-chat",
    }


def test_slot_uses_its_own_key_url_and_model_never_the_main_ones() -> None:
    config = _config(
        llm_route_compact_provider="ChatGPT",
        llm_route_compact_api_key="slot-key",
        llm_route_compact_base_url="https://proxy.example/v1",
        llm_route_compact_model="gpt-5-nano",
    )

    kwargs = resolve_feature_llm_factory_kwargs(config, "compact")

    assert feature_uses_dedicated_llm(config, "compact")
    assert kwargs == {
        "api_key": "slot-key",
        "base_url": "https://proxy.example/v1",
        "llm_provider": "ChatGPT",
        "model": "gpt-5-nano",
    }


def test_slot_defaults_to_the_provider_spec_url_and_model() -> None:
    config = _config(llm_route_proactive_provider="Deepseek", llm_route_proactive_api_key="own")

    kwargs = resolve_feature_llm_factory_kwargs(config, "proactive")

    assert (kwargs["base_url"], kwargs["model"], kwargs["api_key"]) == (
        "https://api.deepseek.com/v1",
        "deepseek-chat",
        "own",
    )


def test_slot_falls_back_to_the_placeholder_model_when_the_spec_has_no_defaults() -> None:
    config = _config(llm_route_memory_provider="Ollama")

    kwargs = resolve_feature_llm_factory_kwargs(config, "memory")

    assert (kwargs["model"], kwargs["base_url"]) == ("qwen2.5:7b", "http://127.0.0.1:11434/v1")


def test_slot_without_its_own_key_is_incomplete_even_if_main_has_one(caplog) -> None:
    config = _config(llm_route_memory_provider="ChatGPT")

    with caplog.at_level("WARNING"):
        assert resolve_feature_llm_factory_kwargs(config, "memory") is None
        assert create_feature_llm_adapter(config, "memory", factory=MagicMock()) is None

    incomplete = [r for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"]
    assert incomplete and all(r.feature == "memory" for r in incomplete)


def test_memory_and_perception_paths_warn_before_falling_back_to_main(caplog) -> None:
    from ai.memory.adapter_factory import memory_llm_factory_kwargs
    from ai.perception.cloud_summary import _resolve_llm_factory_kwargs

    config = _config(llm_route_memory_provider="ChatGPT", llm_route_perception_provider="ChatGPT")
    source = SimpleNamespace(
        config=SimpleNamespace(api_config=config),
        get_llm_api_config=lambda: ("Deepseek", "deepseek-chat", "", "ds-key"),
    )

    with caplog.at_level("WARNING"):
        assert memory_llm_factory_kwargs(source)["llm_provider"] == "Deepseek"
        assert _resolve_llm_factory_kwargs(source)["llm_provider"] == "Deepseek"

    features = {r.feature for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"}
    assert features == {"memory", "perception"}


def test_slot_following_main_never_warns_about_an_incomplete_route(caplog) -> None:
    with caplog.at_level("WARNING"):
        resolve_feature_llm_factory_kwargs(_config(llm_api_key={}), "memory")

    assert not [r for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"]


def test_slot_can_use_a_plugin_llm_without_a_builtin_spec() -> None:
    config = _config(llm_route_memory_provider="my-plugin-llm", llm_route_memory_model="local-model", llm_route_memory_flex=True)

    assert resolve_feature_llm_factory_kwargs(config, "memory") == {
        "api_key": "",
        "base_url": "",
        "llm_provider": "my-plugin-llm",
        "model": "local-model",
    }


def test_flex_is_switched_per_slot_on_supported_providers_only() -> None:
    config = _config(
        llm_route_memory_provider="ChatGPT",
        llm_route_memory_api_key="k",
        llm_route_memory_flex=True,
        llm_route_proactive_provider="ChatGPT",
        llm_route_proactive_api_key="k",
        llm_route_compact_flex=True,
    )

    memory = resolve_feature_llm_factory_kwargs(config, "memory")
    assert (memory["service_tier"], memory["flex_standard_fallback"]) == ("flex", False)
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "proactive")
    assert "flex_standard_fallback" not in resolve_feature_llm_factory_kwargs(config, "proactive")
    # The main model (Deepseek) does not support Flex, so the switch is ignored.
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "compact")
    assert not feature_uses_dedicated_llm(config, "compact")


@pytest.mark.parametrize("provider", ["ChatGPT", "Gemini", "OpenRouter"])
def test_flex_applies_on_every_provider_whose_spec_supports_it(provider) -> None:
    config = _config(llm_route_memory_provider=provider, llm_route_memory_api_key="k", llm_route_memory_flex=True)

    assert resolve_feature_llm_factory_kwargs(config, "memory")["service_tier"] == "flex"
    assert main_llm_service_tier(_config(llm_provider=provider, llm_main_flex=True)) == "flex"


@pytest.mark.parametrize("provider", ["Deepseek", "Claude", "Groq", "通义千问"])
def test_flex_is_never_sent_to_providers_without_spec_support(provider) -> None:
    config = _config(llm_route_memory_provider=provider, llm_route_memory_api_key="k", llm_route_memory_flex=True)

    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "memory")


def test_main_chat_flex_is_independent_from_slots_that_follow_it() -> None:
    config = _config(llm_provider="ChatGPT", llm_main_flex=True, llm_route_compact_flex=True)

    assert main_llm_service_tier(config) == "flex"
    # Same tier as the main chat: reuse the main adapter.
    assert not feature_uses_dedicated_llm(config, "compact")
    # Flex off on this slot: it needs its own default-tier adapter.
    assert feature_uses_dedicated_llm(config, "perception")
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "perception")
    assert main_llm_service_tier(_config(llm_main_flex=True)) is None


def test_main_chat_adapter_kwargs_carry_the_main_flex_tier() -> None:
    config = SimpleNamespace(config=SimpleNamespace(api_config=_config(llm_provider="ChatGPT", llm_main_flex=True)))

    assert with_main_service_tier(config, {"model": "gpt-5-mini"}) == {
        "flex_standard_fallback": False,
        "model": "gpt-5-mini",
        "service_tier": "flex",
    }
    opted_in = SimpleNamespace(
        config=SimpleNamespace(
            api_config=_config(llm_provider="ChatGPT", llm_main_flex=True, llm_main_flex_standard_fallback=True)
        )
    )
    assert with_main_service_tier(opted_in, {})["flex_standard_fallback"] is True
    plain = SimpleNamespace(config=SimpleNamespace(api_config=_config(llm_provider="ChatGPT")))
    assert with_main_service_tier(plain, {"model": "m", "service_tier": "flex"}) == {"model": "m"}


def test_standard_price_fallback_is_off_by_default_and_switched_per_slot() -> None:
    config = _config(
        llm_provider="ChatGPT",
        llm_main_flex=True,
        llm_route_compact_flex=True,
        llm_route_memory_flex=True,
        llm_route_memory_flex_standard_fallback=True,
    )

    assert ApiConfig().llm_main_flex_standard_fallback is False
    assert resolve_feature_llm_factory_kwargs(config, "compact")["flex_standard_fallback"] is False
    assert resolve_feature_llm_factory_kwargs(config, "memory")["flex_standard_fallback"] is True
    # Same tier and fallback as the main chat: reuse it; a different fallback needs its own adapter.
    assert not feature_uses_dedicated_llm(config, "compact")
    assert feature_uses_dedicated_llm(config, "memory")


def test_mock_configs_never_trigger_routing() -> None:
    assert not feature_uses_dedicated_llm(MagicMock(), "compact")
    assert main_llm_service_tier(MagicMock()) is None


def test_bind_feature_adapters_routes_compaction_and_proactive_turns() -> None:
    config = SimpleNamespace(config=SimpleNamespace(api_config=_config(
        llm_route_compact_provider="ChatGPT",
        llm_route_compact_api_key="oa-slot",
        llm_route_proactive_provider="Deepseek",
        llm_route_proactive_api_key="ds-slot",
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
