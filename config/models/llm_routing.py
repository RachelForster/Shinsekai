"""Secondary LLM models and which AI feature each one serves.

The main chat model is configured as before. ``ApiConfig.llm_secondary_models``
lists extra models; each names a provider and lists the features it serves in
``features``. A feature belongs to at most one secondary model; a feature no
model lists uses the main chat model.

* ``provider`` — provider id; empty reuses the main chat model and its
  credentials, so a secondary model can also be "the main model, with its own
  Flex switches".
* ``base_url`` / ``model`` / ``api_key`` — optional overrides; when empty,
  ``config.providers.llm_features`` reuses that provider's already-saved entry
  in ``ApiConfig.llm_api_key`` / ``llm_base_urls`` / ``llm_model`` (never
  borrowing a different provider's key) before falling back to provider defaults.
* ``flex`` — request ``service_tier="flex"`` for the features it serves.
* ``flex_standard_fallback`` — when Flex capacity stays exhausted after the
  retries, send once at the standard price (off by default).

``llm_main_flex`` / ``llm_main_flex_standard_fallback`` are the same switches
for the main chat model. Flex only applies on providers whose spec supports it
(see ``config/specs/llm.py``).

The settings window presents the secondary models as tiers (``LLM_TIERS``): each tier is
one secondary model with a fixed ``id`` and ``name``. A tier whose model was never
chosen still lists its features, so the window remembers where each one belongs, and
those features use the main chat model as if no secondary model listed them.

To add a routable feature, add one entry to ``LLM_FEATURES`` (and its label in
the frontend's ``llmRoutingSchema.ts``), list it under its default tier in
``LLM_TIERS`` and in ``LLM_FEATURES_ADDED_LATER``, and run
``python -m config.models.sync``; the settings UI then offers it and ``config.providers.llm_features`` resolves it.
"""

from __future__ import annotations

from typing import NamedTuple

from pydantic import BaseModel, Field, model_validator

from config.models.common import DefaultIfNone


class LlmFeatureSpec(NamedTuple):
    """One AI feature that issues its own LLM requests and can be routed separately.

    ``inherits_main_flex`` off: with no secondary model of its own the feature uses the
    main chat model at the standard tier, whatever ``llm_main_flex`` says. For requests
    a waiting line depends on, where Flex's slow queue would hold the stage.
    """

    id: str
    description: str
    inherits_main_flex: bool = True


LLM_FEATURES: tuple[LlmFeatureSpec, ...] = (
    LlmFeatureSpec("memory", "long-term memory extraction"),
    LlmFeatureSpec("compact", "conversation history compaction / summaries"),
    LlmFeatureSpec(
        "proactive",
        "proactive speech while nobody is talking: idle / plugin-initiated hidden prompts such as heartbeat questions",
    ),
    LlmFeatureSpec("perception", "cloud summaries of shared-screen perception"),
    LlmFeatureSpec(
        "stage_cues",
        "stage director: tone, expression and motion of each voiced line, decided after the reply",
        inherits_main_flex=False,
    ),
    # Task execution must answer promptly, so neither slot inherits the main chat's Flex.
    LlmFeatureSpec("agent_main", "task execution: planning and multi-step work", inherits_main_flex=False),
    LlmFeatureSpec("agent_quick", "task execution: read-only and simple edits", inherits_main_flex=False),
    # The assistant waits for this answer before each step it may not take by itself.
    LlmFeatureSpec(
        "permission_check",
        "permission check: whether an assistant step may run without asking the user",
        inherits_main_flex=False,
    ),
)

LLM_FEATURE_IDS: tuple[str, ...] = tuple(spec.id for spec in LLM_FEATURES)
LLM_FEATURES_WITHOUT_MAIN_FLEX: frozenset[str] = frozenset(
    spec.id for spec in LLM_FEATURES if not spec.inherits_main_flex
)


class LlmTierSpec(NamedTuple):
    """One tier of the settings window: the secondary model with this ``id``.

    ``name`` is stored with the model and also recognizes one the user named by hand.
    ``features`` is the default share; every feature can be moved to another tier or to
    the main chat model.
    """

    id: str
    name: str
    features: tuple[str, ...]


LLM_TIERS: tuple[LlmTierSpec, ...] = (
    LlmTierSpec("tier_save", "省", ("proactive", "memory", "compact")),
    LlmTierSpec("tier_fast", "快", ("stage_cues", "perception", "agent_quick", "permission_check")),
    LlmTierSpec("tier_strong", "强", ("agent_main",)),
)
LLM_TIER_IDS: frozenset[str] = frozenset(spec.id for spec in LLM_TIERS)
# Features newer than some saved tiers. A saved tier cannot list them, which reads like
# "the user moved it to the main chat model"; they join their default tier once instead.
LLM_FEATURES_ADDED_LATER: tuple[str, ...] = ("permission_check",)

_FLEX = "Flex 节能：在支持的服务商上使用 service_tier=flex（更便宜、更慢），不支持时自动忽略"
_FALLBACK = "Flex 容量不足且多次重试仍失败时，允许按原价（标准档位）发送一次；默认关闭，关闭时直接报错"


class LlmSecondaryModel(BaseModel):
    """One secondary model and the features it serves."""

    id: DefaultIfNone[str] = Field(default="", description="稳定标识（界面生成）")
    name: DefaultIfNone[str] = Field(default="", description="显示名称")
    provider: DefaultIfNone[str] = Field(default="", description="服务商；留空沿用主对话模型及其凭据")
    base_url: DefaultIfNone[str] = Field(default="", description="接口地址；留空使用该服务商默认地址")
    api_key: DefaultIfNone[str] = Field(default="", description="独立的 API Key（不使用主对话的 Key）")
    model: DefaultIfNone[str] = Field(default="", description="模型名；留空使用该服务商默认模型")
    flex: DefaultIfNone[bool] = Field(default=False, description=_FLEX)
    flex_standard_fallback: DefaultIfNone[bool] = Field(default=False, description=_FALLBACK)
    features: DefaultIfNone[list[str]] = Field(default_factory=list, description="由该模型负责的功能 id")


class LlmRoutingSettings(BaseModel):
    """Mixin fields for the main chat Flex switches and the secondary models."""

    llm_main_flex: DefaultIfNone[bool] = Field(default=False, description=f"主对话：{_FLEX}")
    llm_main_flex_standard_fallback: DefaultIfNone[bool] = Field(default=False, description=f"主对话：{_FALLBACK}")
    llm_secondary_models: DefaultIfNone[list[LlmSecondaryModel]] = Field(
        default_factory=list,
        description="副模型列表：每个副模型填写一次，并勾选它负责的功能；未被勾选的功能使用主对话模型",
    )

    llm_placed_features: DefaultIfNone[list[str]] = Field(
        default_factory=list,
        description="后来新增、已经归入默认档位的功能 id；之后由用户自己安排",
    )

    @model_validator(mode="after")
    def _one_secondary_model_per_feature(self) -> "LlmRoutingSettings":
        """Keep each known feature on the first model that lists it; drop unknown and repeated ids."""
        taken: set[str] = set()
        for model in self.llm_secondary_models:
            kept: list[str] = []
            for feature in model.features:
                if feature in LLM_FEATURE_IDS and feature not in taken:
                    taken.add(feature)
                    kept.append(feature)
            if kept != model.features:
                model.features = kept
        for feature in LLM_FEATURES_ADDED_LATER:
            if feature not in self.llm_placed_features:
                if feature not in taken:
                    self._join_default_tier(feature)
                self.llm_placed_features = [*self.llm_placed_features, feature]
        return self

    def _join_default_tier(self, feature: str) -> None:
        home = next((tier.id for tier in LLM_TIERS if feature in tier.features), None)
        for model in self.llm_secondary_models:
            if model.id == home:
                model.features = [*model.features, feature]
                return


def _is_unset_tier(model: LlmSecondaryModel) -> bool:
    """True for a tier without a model or a Flex switch of its own: it only records which features it holds."""
    return model.id in LLM_TIER_IDS and not model.provider.strip() and not model.flex


def secondary_model_for(api_config: object, feature: str) -> LlmSecondaryModel | None:
    """Return the secondary model serving ``feature``; ``None`` when it uses the main chat model."""
    if feature not in LLM_FEATURE_IDS:
        return None
    models = getattr(api_config, "llm_secondary_models", None)
    if not isinstance(models, list):
        return None
    for model in models:
        if isinstance(model, LlmSecondaryModel) and feature in model.features:
            return None if _is_unset_tier(model) else model
    return None


__all__ = [
    "LLM_FEATURES",
    "LLM_FEATURES_ADDED_LATER",
    "LLM_FEATURE_IDS",
    "LLM_FEATURES_WITHOUT_MAIN_FLEX",
    "LLM_TIERS",
    "LLM_TIER_IDS",
    "LlmFeatureSpec",
    "LlmRoutingSettings",
    "LlmSecondaryModel",
    "LlmTierSpec",
    "secondary_model_for",
]
