"""The settings window's model tiers: secondary models with a fixed id, name and default features."""

from __future__ import annotations

import pytest

from config.models import ApiConfig
from config.models.llm_routing import (
    LLM_FEATURE_IDS,
    LLM_FEATURES_WITHOUT_MAIN_FLEX,
    LLM_TIERS,
    secondary_model_for,
)
from config.providers.llm_features import feature_uses_dedicated_llm, resolve_feature_llm_factory_kwargs

pytestmark = pytest.mark.unit


def _config(**overrides) -> ApiConfig:
    values = {
        "llm_api_key": {"Deepseek": "ds-key", "ChatGPT": "oa-key"},
        "llm_model": {"Deepseek": "deepseek-chat", "ChatGPT": "gpt-5-mini"},
        "llm_provider": "Deepseek",
        **overrides,
    }
    return ApiConfig(**values)


def _tiers(**chosen: dict) -> list[dict]:
    """The tiers as the settings window saves them: all three, with the default features."""
    return [
        {"id": spec.id, "name": spec.name, "features": list(spec.features), **chosen.get(spec.id, {})}
        for spec in LLM_TIERS
    ]


def test_default_tiers_hold_every_feature_exactly_once() -> None:
    assert {spec.id: (spec.name, set(spec.features)) for spec in LLM_TIERS} == {
        "tier_save": ("省", {"proactive", "memory", "compact"}),
        "tier_fast": ("快", {"stage_cues", "perception", "agent_quick", "permission_check"}),
        "tier_strong": ("强", {"agent_main"}),
    }
    assert sorted(feature for spec in LLM_TIERS for feature in spec.features) == sorted(LLM_FEATURE_IDS)


def test_a_tier_serves_its_features_with_its_own_model() -> None:
    config = _config(llm_secondary_models=_tiers(tier_fast={"provider": "ChatGPT", "model": "gpt-5-nano"}))

    for feature in LLM_FEATURE_IDS:
        kwargs = resolve_feature_llm_factory_kwargs(config, feature)
        expected = "gpt-5-nano" if feature in LLM_TIERS[1].features else "deepseek-chat"
        assert kwargs["model"] == expected, feature


def test_a_tier_without_a_model_behaves_as_if_its_features_were_not_assigned() -> None:
    main = {"llm_provider": "ChatGPT", "llm_main_flex": True, "llm_main_flex_standard_fallback": True}
    unassigned = _config(**main)
    tiered = _config(**main, llm_secondary_models=_tiers())

    # The tiers still remember their features.
    assert [model.features for model in tiered.llm_secondary_models] == [list(spec.features) for spec in LLM_TIERS]
    for feature in LLM_FEATURE_IDS:
        assert secondary_model_for(tiered, feature) is None
        kwargs = resolve_feature_llm_factory_kwargs(tiered, feature)
        assert kwargs == resolve_feature_llm_factory_kwargs(unassigned, feature)
        assert ("service_tier" in kwargs) is (feature not in LLM_FEATURES_WITHOUT_MAIN_FLEX), feature
        assert feature_uses_dedicated_llm(tiered, feature) is feature_uses_dedicated_llm(unassigned, feature)


def test_a_tier_can_use_the_main_model_with_its_own_flex_switch() -> None:
    config = _config(llm_provider="ChatGPT", llm_secondary_models=_tiers(tier_save={"flex": True}))

    for feature in ("proactive", "memory", "compact"):
        kwargs = resolve_feature_llm_factory_kwargs(config, feature)
        assert (kwargs["model"], kwargs["service_tier"]) == ("gpt-5-mini", "flex")
    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "agent_main")


def test_a_model_from_before_the_tiers_can_still_turn_flex_off_for_its_features() -> None:
    config = _config(
        llm_provider="ChatGPT",
        llm_main_flex=True,
        llm_secondary_models=[{"id": "route-1", "features": ["memory"]}],
    )

    assert "service_tier" not in resolve_feature_llm_factory_kwargs(config, "memory")
    assert resolve_feature_llm_factory_kwargs(config, "compact")["service_tier"] == "flex"


def test_the_permission_check_joins_a_saved_fast_tier_once() -> None:
    """Tiers saved before it existed get it; moving it to the main model afterwards stays."""
    fast = {"id": "tier_fast", "name": "快", "provider": "ChatGPT", "model": "gpt-5-nano", "features": ["agent_quick"]}
    loaded = _config(llm_secondary_models=[fast])
    assert loaded.llm_secondary_models[0].features == ["agent_quick", "permission_check"]

    saved = loaded.model_dump(mode="json")
    saved["llm_secondary_models"][0]["features"] = ["agent_quick"]
    assert ApiConfig(**saved).llm_secondary_models[0].features == ["agent_quick"]
