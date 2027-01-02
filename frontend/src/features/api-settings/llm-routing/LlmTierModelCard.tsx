import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import {
  featureInheritsMainFlex,
  LLM_ROUTED_FEATURES,
  type ConfiguredLlmProviderInfo,
  type LlmRoutedFeature,
} from "../../../entities/config/llmRoutingSchema";
import {
  EMPTY_TIER_SLOT,
  LLM_TIER_LABELS,
  type LlmModelTier,
  type LlmTierId,
  type LlmTierPlan,
  type LlmTierSlot,
} from "../../../entities/config/llmTierSchema";
import { llmProviderSupportsFlexFromSpec } from "../../../shared/config/providerSpecs";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import type { LlmModelOption } from "../../../shared/platform/types";
import { FieldHelpTooltip, IconButton, Select, Switch } from "../../../shared/ui";
import { EditableModelSelect } from "../EditableModelSelect";
import { LlmTierCard } from "./LlmTierCard";

interface LlmTierModelCardProps {
  configuredProviders: readonly ConfiguredLlmProviderInfo[];
  disabled: boolean;
  fetchPending: boolean;
  footer?: ReactNode;
  /** The main chat's Flex is on and its provider supports it. */
  mainFlexActive: boolean;
  mainProvider: string;
  missingKey: boolean;
  modelOptions: LlmModelOption[];
  onFetchModels: () => void;
  onMoveFeature: (feature: LlmRoutedFeature, tier: LlmTierId) => void;
  onSlotChange: (slot: LlmTierSlot) => void;
  plan: LlmTierPlan;
  savedModelHint: string;
  tier: LlmModelTier;
}

/** A tier with a model of its own: provider, model and Flex. Without a provider it uses the main chat model. */
export function LlmTierModelCard({
  configuredProviders,
  disabled,
  fetchPending,
  footer,
  mainFlexActive,
  mainProvider,
  missingKey,
  modelOptions,
  onFetchModels,
  onMoveFeature,
  onSlotChange,
  plan,
  savedModelHint,
  tier,
}: LlmTierModelCardProps) {
  const { t } = useI18n();
  const slot = plan.slots[tier];
  const title = t(LLM_TIER_LABELS[tier].title);
  const supportsFlex = llmProviderSupportsFlexFromSpec(slot.provider || mainProvider);
  const flex = supportsFlex && slot.flex;
  const providerLabel = (provider: string) => formatLlmProviderLabel(provider, t) || provider;
  const followingMainFlex =
    !slot.provider && !slot.flex && mainFlexActive
      ? LLM_ROUTED_FEATURES.filter((item) => plan.tierOf[item.id] === tier && featureInheritsMainFlex(item.id))
      : [];

  const chooseProvider = (provider: string) => {
    const keepsFlex = slot.flex && llmProviderSupportsFlexFromSpec(provider || mainProvider) && Boolean(provider);
    onSlotChange({
      ...EMPTY_TIER_SLOT,
      flex: keepsFlex,
      flexStandardFallback: keepsFlex && slot.flexStandardFallback,
      provider,
    });
  };

  return (
    <LlmTierCard
      controls={
        <>
          <Select
            aria-label={t("api.schema.llmRouting.tierProviderLabel", { tier: title })}
            className="llm-tier-card__provider"
            disabled={disabled}
            onChange={(event) => chooseProvider(event.target.value.trim())}
            value={slot.provider}
          >
            <option value="">
              {t("api.schema.llmRouting.followMainOption", { main: providerLabel(mainProvider) })}
            </option>
            <optgroup label={t("api.schema.llmRouting.configuredGroup")}>
              {configuredProviders.map((item) => (
                <option key={item.provider} value={item.provider}>
                  {item.isMain
                    ? t("api.schema.llmRouting.sameProviderAsMain", { provider: providerLabel(item.provider) })
                    : providerLabel(item.provider)}
                </option>
              ))}
            </optgroup>
            {slot.provider && !configuredProviders.some((item) => item.provider === slot.provider) ? (
              <option value={slot.provider}>
                {t("api.schema.llmRouting.unconfiguredOption", { provider: providerLabel(slot.provider) })}
              </option>
            ) : null}
          </Select>
          <div className="llm-routing-flex-inline">
            <span className="llm-routing-flex-inline__label">Flex</span>
            <Switch
              aria-label={`${title} Flex`}
              checked={flex}
              disabled={disabled || !supportsFlex}
              onChange={(event) =>
                onSlotChange({
                  ...slot,
                  flex: event.target.checked,
                  flexStandardFallback: event.target.checked && slot.flexStandardFallback,
                })
              }
            />
          </div>
        </>
      }
      disabled={disabled}
      footer={footer}
      onMoveFeature={onMoveFeature}
      plan={plan}
      tier={tier}
    >
      {slot.provider || flex ? (
        <div className="llm-tier-card__sub">
          {slot.provider ? (
            <div className="llm-tier-card__model">
              <span className="llm-tier-card__label">{t("api.schema.llmRouting.model")}</span>
              <EditableModelSelect
                disabled={disabled}
                id={`llm-routing-model-${tier}`}
                onChange={(model) => onSlotChange({ ...slot, model })}
                options={modelOptions}
                placeholder={
                  savedModelHint
                    ? t("api.schema.llmRouting.modelDefaultHint", { model: savedModelHint })
                    : t("api.schema.llmRouting.modelPlaceholder")
                }
                value={slot.model}
              />
              <IconButton
                disabled={disabled || fetchPending}
                label={t("api.llm.fetchModels")}
                onClick={() => onFetchModels()}
              >
                <RefreshCw aria-hidden className={`icon-button__icon${fetchPending ? " llm-routing-spin" : ""}`} />
              </IconButton>
            </div>
          ) : null}
          {flex ? (
            <div className="llm-routing-flex-inline llm-routing-flex-inline--sub">
              <span className="llm-routing-flex-inline__label">{t("api.schema.llmRouting.flexStandardFallback")}</span>
              <FieldHelpTooltip
                id={`llm-routing-fallback-${tier}`}
                text={t("api.schema.llmRouting.flexStandardFallbackDesc")}
              />
              <Switch
                aria-label={`${title} ${t("api.schema.llmRouting.flexStandardFallback")}`}
                checked={slot.flexStandardFallback}
                disabled={disabled}
                onChange={(event) => onSlotChange({ ...slot, flexStandardFallback: event.target.checked })}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {missingKey ? <span className="llm-tier-card__warn">{t("api.schema.llmRouting.missingProviderKey")}</span> : null}
      {slot.provider && slot.apiKey ? (
        <span className="llm-tier-card__desc">{t("api.schema.llmRouting.tierOwnKey")}</span>
      ) : null}
      {followingMainFlex.length ? (
        <span className="llm-tier-card__desc">
          {t("api.schema.llmRouting.tierFollowsMainFlex", {
            features: followingMainFlex.map((item) => t(item.title)).join(t("api.schema.llmRouting.listSeparator")),
          })}
        </span>
      ) : null}
    </LlmTierCard>
  );
}
