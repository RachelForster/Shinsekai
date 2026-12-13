"""Per-feature model slots and per-slot / main-chat Flex switches."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.llm.adapters.openai import OpenAIAdapter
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


def test_slot_without_its_own_key_is_incomplete_even_if_main_has_one() -> None:
    config = _config(llm_route_memory_provider="ChatGPT")

    assert resolve_feature_llm_factory_kwargs(config, "memory") is None
    assert create_feature_llm_adapter(config, "memory", factory=MagicMock()) is None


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

    assert resolve_feature_llm_factory_kwargs(config, "memory")["service_tier"] == "flex"
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "proactive")
    # The main model (Deepseek) does not support Flex, so the switch is ignored.
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "compact")
    assert not feature_uses_dedicated_llm(config, "compact")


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

    assert with_main_service_tier(config, {"model": "gpt-5-mini"}) == {"model": "gpt-5-mini", "service_tier": "flex"}
    plain = SimpleNamespace(config=SimpleNamespace(api_config=_config(llm_provider="ChatGPT")))
    assert with_main_service_tier(plain, {"model": "m", "service_tier": "flex"}) == {"model": "m"}


def test_mock_configs_never_trigger_routing() -> None:
    assert not feature_uses_dedicated_llm(MagicMock(), "compact")
    assert main_llm_service_tier(MagicMock()) is None


class _TierError(Exception):
    def __init__(self, status_code: int | None, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


class _Completions:
    def __init__(self, *errors: Exception) -> None:
        self.calls: list[dict] = []
        self.errors = list(errors)

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.errors:
            raise self.errors.pop(0)
        return SimpleNamespace(choices=[])


def _flex_adapter(*errors: Exception) -> tuple[OpenAIAdapter, _Completions]:
    adapter = OpenAIAdapter(api_key="sk", model="gpt-5-mini", service_tier="flex")
    completions = _Completions(*errors)
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    return adapter, completions


def _tiers(completions: _Completions) -> list:
    return [call.get("service_tier") for call in completions.calls]


def test_openai_adapter_sends_flex_tier() -> None:
    adapter, completions = _flex_adapter()

    assert adapter.chat([{"role": "user", "content": "hi"}]) is not None
    assert _tiers(completions) == ["flex"]


def test_explicit_service_tier_rejection_falls_back_and_stops_sending_the_tier() -> None:
    adapter, completions = _flex_adapter(_TierError(400, "Unsupported parameter: 'service_tier'"))

    assert adapter.chat([{"role": "user", "content": "hi"}]) is not None
    adapter.chat([{"role": "user", "content": "again"}])

    assert _tiers(completions) == ["flex", None, None]


def test_flex_capacity_429_retries_once_but_keeps_flex_for_later_requests() -> None:
    adapter, completions = _flex_adapter(_TierError(429, "Resource Unavailable for flex processing"))

    assert adapter.chat([{"role": "user", "content": "hi"}]) is not None
    adapter.chat([{"role": "user", "content": "again"}])

    assert _tiers(completions) == ["flex", None, "flex"]


@pytest.mark.parametrize(
    "error",
    [_TierError(None, "Request timed out"), _TierError(500, "server error"), _TierError(400, "bad messages")],
)
def test_other_flex_failures_are_never_resent(error) -> None:
    adapter, completions = _flex_adapter(error)

    try:
        adapter.chat([{"role": "user", "content": "hi"}])
    except Exception:
        pass

    assert _tiers(completions) == ["flex"]


def test_openai_adapter_without_tier_sends_no_service_tier() -> None:
    adapter = OpenAIAdapter(api_key="sk", model="gpt-4o")
    completions = _Completions()
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    adapter.chat([{"role": "user", "content": "hi"}])

    assert "service_tier" not in completions.calls[0]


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
