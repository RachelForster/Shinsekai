"""Per-feature model slots and per-slot / main-chat Flex switches."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.runtime.feature_llm_adapters import (
    bind_feature_llm_adapters,
    create_feature_llm_adapter,
    create_isolated_feature_llm_adapter,
    turn_llm_adapter,
    with_main_service_tier,
)
from config.models import ApiConfig
from config.models.llm_routing import LLM_FEATURE_IDS, LLM_FEATURES, LlmSecondaryModel, secondary_model_for
from config.providers.llm_features import (
    feature_uses_dedicated_llm,
    main_llm_service_tier,
    resolve_feature_llm_factory_kwargs,
)
from sdk.messages import PLUGIN_PROMPT_SOURCE

pytestmark = pytest.mark.unit


def _config(**overrides) -> ApiConfig:
    """Build an ApiConfig; ``<feature>_<setting>`` keys become one secondary model per feature."""
    models: dict[str, dict] = {}
    for key in list(overrides):
        feature, _, setting = key.partition("_")
        if feature in LLM_FEATURE_IDS and setting:
            models.setdefault(feature, {"features": [feature], "name": feature})[setting] = overrides.pop(key)
    values = {
        "llm_api_key": {"Deepseek": "ds-key", "ChatGPT": "oa-key"},
        "llm_model": {"Deepseek": "deepseek-chat", "ChatGPT": "gpt-5-mini"},
        "llm_provider": "Deepseek",
        "llm_secondary_models": list(models.values()),
        **overrides,
    }
    return ApiConfig(**values)


def test_secondary_models_are_a_list_and_features_come_from_one_registry() -> None:
    assert "llm_main_flex" in ApiConfig.model_fields
    assert ApiConfig().llm_secondary_models == []
    assert LLM_FEATURE_IDS == tuple(spec.id for spec in LLM_FEATURES)
    assert len(set(LLM_FEATURE_IDS)) == len(LLM_FEATURE_IDS)


def test_one_secondary_model_serves_several_features_with_one_set_of_credentials() -> None:
    config = _config(
        llm_secondary_models=[
            {
                "api_key": "cheap-key",
                "features": ["memory", "compact", "perception"],
                "model": "gpt-5-nano",
                "name": "cheap",
                "provider": "ChatGPT",
            }
        ]
    )

    for feature in ("memory", "compact", "perception"):
        kwargs = resolve_feature_llm_factory_kwargs(config, feature)
        assert (kwargs["llm_provider"], kwargs["model"], kwargs["api_key"]) == ("ChatGPT", "gpt-5-nano", "cheap-key")
    # Not ticked on any secondary model: the main chat model.
    assert not feature_uses_dedicated_llm(config, "proactive")
    assert resolve_feature_llm_factory_kwargs(config, "proactive")["llm_provider"] == "Deepseek"


def test_a_feature_belongs_to_the_first_secondary_model_that_lists_it() -> None:
    config = _config(
        llm_secondary_models=[
            {"features": ["memory", "memory", "not-a-feature"], "name": "a", "provider": "ChatGPT"},
            {"features": ["memory", "compact"], "name": "b", "provider": "Deepseek"},
        ]
    )

    first, second = config.llm_secondary_models
    assert first.features == ["memory"]
    assert second.features == ["compact"]
    assert secondary_model_for(config, "memory") is first
    assert secondary_model_for(config, "compact") is second
    assert secondary_model_for(config, "proactive") is None
    assert secondary_model_for(config, "not-a-feature") is None


def test_a_newly_registered_feature_is_routable_without_other_changes(monkeypatch) -> None:
    import config.models.llm_routing as routing
    import config.providers.llm_features as features

    extended = (*LLM_FEATURE_IDS, "translate")
    monkeypatch.setattr(routing, "LLM_FEATURE_IDS", extended)
    monkeypatch.setattr(features, "LLM_FEATURE_IDS", extended)
    config = _config(
        llm_secondary_models=[{"api_key": "k", "features": ["translate"], "name": "t", "provider": "ChatGPT"}]
    )

    assert config.llm_secondary_models[0].features == ["translate"]
    assert resolve_feature_llm_factory_kwargs(config, "translate")["llm_provider"] == "ChatGPT"
    assert isinstance(secondary_model_for(config, "translate"), LlmSecondaryModel)


def test_secondary_model_without_provider_follows_the_main_chat_model() -> None:
    config = _config(memory_model="ignored-without-provider")

    assert not feature_uses_dedicated_llm(config, "memory")
    assert resolve_feature_llm_factory_kwargs(config, "memory") == {
        "api_key": "ds-key",
        "base_url": "https://api.deepseek.com/v1",
        "llm_provider": "Deepseek",
        "model": "deepseek-chat",
    }


def test_secondary_model_inherits_saved_provider_credentials_when_slot_fields_empty() -> None:
    config = _config(
        llm_base_urls={"ChatGPT": "https://saved-openai.example/v1"},
        compact_provider="ChatGPT",
    )

    kwargs = resolve_feature_llm_factory_kwargs(config, "compact")

    assert feature_uses_dedicated_llm(config, "compact")
    assert kwargs == {
        "api_key": "oa-key",
        "base_url": "https://saved-openai.example/v1",
        "llm_provider": "ChatGPT",
        "model": "gpt-5-mini",
    }


def test_secondary_model_same_provider_as_main_with_different_model_inherits_key_and_url() -> None:
    config = _config(
        llm_base_urls={"Deepseek": "https://custom-ds.example/v1"},
        proactive_provider="Deepseek",
        proactive_model="deepseek-reasoner",
    )

    kwargs = resolve_feature_llm_factory_kwargs(config, "proactive")

    assert feature_uses_dedicated_llm(config, "proactive")
    assert kwargs == {
        "api_key": "ds-key",
        "base_url": "https://custom-ds.example/v1",
        "llm_provider": "Deepseek",
        "model": "deepseek-reasoner",
    }


def test_secondary_model_explicit_fields_override_saved_provider_map() -> None:
    config = _config(
        llm_base_urls={"ChatGPT": "https://saved-openai.example/v1"},
        compact_provider="ChatGPT",
        compact_api_key="slot-key",
        compact_base_url="https://proxy.example/v1",
        compact_model="gpt-5-nano",
    )

    kwargs = resolve_feature_llm_factory_kwargs(config, "compact")

    assert feature_uses_dedicated_llm(config, "compact")
    assert kwargs == {
        "api_key": "slot-key",
        "base_url": "https://proxy.example/v1",
        "llm_provider": "ChatGPT",
        "model": "gpt-5-nano",
    }


def test_secondary_model_defaults_to_the_provider_spec_url_and_model() -> None:
    config = _config(proactive_provider="Deepseek", proactive_api_key="own")

    kwargs = resolve_feature_llm_factory_kwargs(config, "proactive")

    assert (kwargs["base_url"], kwargs["model"], kwargs["api_key"]) == (
        "https://api.deepseek.com/v1",
        "deepseek-chat",
        "own",
    )


def test_secondary_model_falls_back_to_the_placeholder_model_when_the_spec_has_no_defaults() -> None:
    config = _config(memory_provider="Ollama")

    kwargs = resolve_feature_llm_factory_kwargs(config, "memory")

    assert (kwargs["model"], kwargs["base_url"]) == ("qwen2.5:7b", "http://127.0.0.1:11434/v1")


def test_secondary_model_without_saved_or_own_key_is_incomplete_even_if_main_has_one(caplog) -> None:
    config = _config(memory_provider="Gemini")

    with caplog.at_level("WARNING"):
        assert resolve_feature_llm_factory_kwargs(config, "memory") is None
        assert create_feature_llm_adapter(config, "memory", factory=MagicMock()) is None

    incomplete = [r for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"]
    assert incomplete and all(r.feature == "memory" for r in incomplete)


def test_memory_and_perception_paths_warn_before_falling_back_to_main(caplog) -> None:
    from ai.memory.adapter_factory import memory_llm_factory_kwargs
    from ai.perception.cloud_summary import _resolve_llm_factory_kwargs

    config = _config(memory_provider="Gemini", perception_provider="Gemini")
    source = SimpleNamespace(
        config=SimpleNamespace(api_config=config),
        get_llm_api_config=lambda: ("Deepseek", "deepseek-chat", "", "ds-key"),
    )

    with caplog.at_level("WARNING"):
        assert memory_llm_factory_kwargs(source)["llm_provider"] == "Deepseek"
        assert _resolve_llm_factory_kwargs(source)["llm_provider"] == "Deepseek"

    features = {r.feature for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"}
    assert features == {"memory", "perception"}


def test_secondary_model_following_main_never_warns_about_an_incomplete_route(caplog) -> None:
    with caplog.at_level("WARNING"):
        resolve_feature_llm_factory_kwargs(_config(llm_api_key={}), "memory")

    assert not [r for r in caplog.records if getattr(r, "event", "") == "llm.feature_route.incomplete"]


def test_secondary_model_can_use_a_plugin_llm_without_a_builtin_spec() -> None:
    config = _config(memory_provider="my-plugin-llm", memory_model="local-model", memory_flex=True)

    assert resolve_feature_llm_factory_kwargs(config, "memory") == {
        "api_key": "",
        "base_url": "",
        "llm_provider": "my-plugin-llm",
        "model": "local-model",
    }


def test_flex_is_switched_per_secondary_model_on_supported_providers_only() -> None:
    config = _config(
        memory_provider="ChatGPT",
        memory_api_key="k",
        memory_flex=True,
        proactive_provider="ChatGPT",
        proactive_api_key="k",
        compact_flex=True,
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
    config = _config(memory_provider=provider, memory_api_key="k", memory_flex=True)

    assert resolve_feature_llm_factory_kwargs(config, "memory")["service_tier"] == "flex"
    assert main_llm_service_tier(_config(llm_provider=provider, llm_main_flex=True)) == "flex"


@pytest.mark.parametrize("provider", ["Deepseek", "Claude", "Groq", "通义千问"])
def test_flex_is_never_sent_to_providers_without_spec_support(provider) -> None:
    config = _config(memory_provider=provider, memory_api_key="k", memory_flex=True)

    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "memory")


def test_main_chat_flex_is_independent_from_secondary_models_that_reuse_it() -> None:
    config = _config(llm_provider="ChatGPT", llm_main_flex=True, compact_flex=True)

    assert main_llm_service_tier(config) == "flex"
    # Same tier as the main chat: reuse the main adapter.
    assert not feature_uses_dedicated_llm(config, "compact")
    # Not on any secondary model: the main chat model with the main chat's Flex.
    assert not feature_uses_dedicated_llm(config, "perception")
    assert resolve_feature_llm_factory_kwargs(config, "perception")["service_tier"] == "flex"
    # A secondary model that reuses the main model with Flex off needs its own default-tier adapter.
    plain = _config(llm_provider="ChatGPT", llm_main_flex=True, memory_flex=False)
    assert feature_uses_dedicated_llm(plain, "memory")
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(plain, "memory")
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


def test_standard_price_fallback_is_off_by_default_and_switched_per_secondary_model() -> None:
    config = _config(
        llm_provider="ChatGPT",
        llm_main_flex=True,
        compact_flex=True,
        memory_flex=True,
        memory_flex_standard_fallback=True,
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
        compact_provider="ChatGPT",
        compact_api_key="oa-slot",
        proactive_provider="Deepseek",
        proactive_api_key="ds-slot",
        proactive_model="deepseek-reasoner",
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


def _recording_factory() -> MagicMock:
    factory = MagicMock()
    factory.create_adapter.side_effect = lambda **kwargs: SimpleNamespace(kwargs=kwargs)
    return factory


def test_stage_cues_without_its_own_model_never_inherits_the_main_chat_flex() -> None:
    config = _config(llm_provider="ChatGPT", llm_main_flex=True, llm_main_flex_standard_fallback=True)

    kwargs = resolve_feature_llm_factory_kwargs(config, "stage_cues")
    assert (kwargs["llm_provider"], kwargs["model"]) == ("ChatGPT", "gpt-5-mini")
    assert "service_tier" not in kwargs and "flex_standard_fallback" not in kwargs
    # Other features still follow the main chat's Flex.
    assert resolve_feature_llm_factory_kwargs(config, "memory")["service_tier"] == "flex"
    # So it cannot share the Flex main adapter and gets a standard-tier one of its own.
    assert feature_uses_dedicated_llm(config, "stage_cues")
    adapter = create_feature_llm_adapter(config, "stage_cues", factory=_recording_factory())
    assert adapter is not None and "service_tier" not in adapter.kwargs


def _stage_cues_model(**fields) -> list[dict]:
    return [{"features": ["stage_cues"], "name": "cues", **fields}]


def test_stage_cues_with_its_own_model_uses_that_models_flex_switch() -> None:
    flex = _config(llm_provider="ChatGPT", llm_secondary_models=_stage_cues_model(provider="ChatGPT", flex=True))
    standard = _config(
        llm_provider="ChatGPT",
        llm_main_flex=True,
        llm_secondary_models=_stage_cues_model(provider="ChatGPT", model="gpt-5-nano"),
    )
    main_model_with_flex = _config(llm_provider="ChatGPT", llm_secondary_models=_stage_cues_model(flex=True))

    assert resolve_feature_llm_factory_kwargs(flex, "stage_cues")["service_tier"] == "flex"
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(standard, "stage_cues")
    assert resolve_feature_llm_factory_kwargs(standard, "stage_cues")["model"] == "gpt-5-nano"
    assert resolve_feature_llm_factory_kwargs(main_model_with_flex, "stage_cues")["service_tier"] == "flex"


AGENT_FEATURES = ("agent_main", "agent_quick", "permission_check")


@pytest.mark.parametrize("feature", AGENT_FEATURES)
def test_task_execution_slots_are_routable_and_never_inherit_the_main_flex(feature: str) -> None:
    assert feature in LLM_FEATURE_IDS
    unrouted = _config(llm_provider="ChatGPT", llm_main_flex=True, llm_main_flex_standard_fallback=True)

    # Not configured: the main chat model, at the standard tier.
    kwargs = resolve_feature_llm_factory_kwargs(unrouted, feature)
    assert (kwargs["llm_provider"], kwargs["model"]) == ("ChatGPT", "gpt-5-mini")
    assert "service_tier" not in kwargs and "flex_standard_fallback" not in kwargs
    assert secondary_model_for(unrouted, feature) is None
    assert resolve_feature_llm_factory_kwargs(unrouted, "memory")["service_tier"] == "flex"

    routed = _config(
        llm_secondary_models=[{"features": [feature], "name": "strong", "provider": "ChatGPT", "model": "gpt-5"}]
    )
    kwargs = resolve_feature_llm_factory_kwargs(routed, feature)
    assert (kwargs["llm_provider"], kwargs["model"], kwargs["api_key"]) == ("ChatGPT", "gpt-5", "oa-key")
    assert feature_uses_dedicated_llm(routed, feature)


def test_task_execution_slots_are_independent_of_each_other() -> None:
    config = _config(
        llm_secondary_models=[
            {"features": ["agent_main"], "name": "strong", "provider": "ChatGPT", "model": "gpt-5"},
            {"features": ["agent_quick", "agent_main"], "name": "light", "provider": "ChatGPT", "model": "gpt-5-nano"},
        ]
    )

    assert resolve_feature_llm_factory_kwargs(config, "agent_main")["model"] == "gpt-5"
    assert resolve_feature_llm_factory_kwargs(config, "agent_quick")["model"] == "gpt-5-nano"
    # A feature belongs to the first model listing it, so the repeat on "light" is dropped.
    assert config.llm_secondary_models[1].features == ["agent_quick"]


def test_saved_configs_from_before_the_task_slots_still_load() -> None:
    from config.models.api_settings import normalize_api_config_dict
    from core.storage.codecs import PydanticYamlCodec

    saved = b"""
llm_provider: Deepseek
llm_api_key: {Deepseek: ds-key}
llm_model: {Deepseek: deepseek-chat}
llm_secondary_models:
  - id: route-1
    name: ''
    provider: Deepseek
    model: deepseek-reasoner
    features: [proactive, perception, stage_cues, translate]
"""

    config = PydanticYamlCodec(ApiConfig, pre_decode=normalize_api_config_dict).decode(saved)

    # Known features are kept as saved; an unknown id is dropped, as before.
    assert config.llm_secondary_models[0].features == ["proactive", "perception", "stage_cues"]
    for feature in AGENT_FEATURES:
        assert secondary_model_for(config, feature) is None
        kwargs = resolve_feature_llm_factory_kwargs(config, feature)
        assert (kwargs["llm_provider"], kwargs["model"]) == ("Deepseek", "deepseek-chat")


def test_isolated_adapter_is_new_even_when_the_feature_could_share_the_main_one() -> None:
    config = _config(llm_provider="ChatGPT")

    assert not feature_uses_dedicated_llm(config, "stage_cues")
    assert create_feature_llm_adapter(config, "stage_cues", factory=_recording_factory()) is None
    adapter = create_isolated_feature_llm_adapter(config, "stage_cues", factory=_recording_factory())
    assert adapter.kwargs["llm_provider"] == "ChatGPT"
    assert create_isolated_feature_llm_adapter(None, "stage_cues", factory=_recording_factory()) is None
