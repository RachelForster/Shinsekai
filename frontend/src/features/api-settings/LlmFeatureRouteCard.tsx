import { Archive, Brain, Clapperboard, Monitor, RefreshCw, Sparkles, Wrench, Zap } from "lucide-react";
import type { ReactNode } from "react";

import {
  inheritedFlex,
  type ConfiguredLlmProviderInfo,
  type LlmFeatureRouteState,
  type LlmRoutedFeature,
} from "../../entities/config/llmRoutingSchema";
import { llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import { formatLlmProviderLabel, useI18n } from "../../shared/i18n";
import type { MessageKey } from "../../shared/i18n/messages";
import type { LlmModelOption } from "../../shared/platform/types";
import { FieldHelpTooltip, IconButton, Select, Switch } from "../../shared/ui";
import { EditableModelSelect } from "./EditableModelSelect";

const FEATURE_ICONS: Record<LlmRoutedFeature, typeof Brain> = {
  agent_main: Wrench,
  agent_quick: Zap,
  compact: Archive,
  memory: Brain,
  perception: Monitor,
  proactive: Sparkles,
  stage_cues: Clapperboard,
};

interface LlmFeatureRouteCardProps {
  /** A setting of the feature itself, shown under its route. */
  children?: ReactNode;
  configuredProviders: readonly ConfiguredLlmProviderInfo[];
  disabled: boolean;
  feature: { description: MessageKey; id: LlmRoutedFeature; title: MessageKey };
  fetchPending: boolean;
  hasUnconfiguredSelection: boolean;
  mainFlex: boolean;
  mainFlexFallback: boolean;
  mainProvider: string;
  mainProviderLabel: string;
  mainSupportsFlex: boolean;
  missingKey: boolean;
  modelOptions: LlmModelOption[];
  onFetchModels: (provider: string) => void;
  onPatchRoute: (patch: Partial<LlmFeatureRouteState>) => void;
  onProviderChange: (nextProvider: string) => void;
  route: LlmFeatureRouteState;
  savedModelHint: string;
}

export function LlmFeatureRouteCard({
  children,
  configuredProviders,
  disabled,
  feature,
  fetchPending,
  hasUnconfiguredSelection,
  mainFlex,
  mainFlexFallback,
  mainProvider,
  mainProviderLabel,
  mainSupportsFlex,
  missingKey,
  modelOptions,
  onFetchModels,
  onPatchRoute,
  onProviderChange,
  route,
  savedModelHint,
}: LlmFeatureRouteCardProps) {
  const { t } = useI18n();
  const Icon = FEATURE_ICONS[feature.id];
  const effectiveProvider = route.provider.trim() || mainProvider;
  const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
  const inherited = inheritedFlex(feature.id, mainSupportsFlex && mainFlex, mainFlexFallback);

  return (
    <div
      className="llm-routing-feature-card"
      data-custom={route.provider || route.isCustomFlex ? "true" : undefined}
      data-feature={feature.id}
    >
      <div className="llm-routing-feature-card__row">
        <div className="llm-routing-feature-card__meta">
          <span className="llm-routing-feature-card__icon">
            <Icon aria-hidden size={16} />
          </span>
          <div className="llm-routing-feature-card__text">
            <span className="llm-routing-feature-card__title">{t(feature.title)}</span>
            <span className="llm-routing-feature-card__desc">{t(feature.description)}</span>
          </div>
        </div>
        <div className="llm-routing-feature-card__actions">
          <Select
            aria-label={t(feature.title)}
            className="llm-routing-feature-card__provider"
            disabled={disabled}
            onChange={(event) => onProviderChange(event.target.value)}
            value={route.provider}
          >
            <option value="">{t("api.schema.llmRouting.followMainOption", { main: mainProviderLabel })}</option>
            <optgroup label={t("api.schema.llmRouting.configuredGroup")}>
              {configuredProviders.map((item) => {
                const label = formatLlmProviderLabel(item.provider, t) || item.provider;
                return (
                  <option key={item.provider} value={item.provider}>
                    {item.isMain ? t("api.schema.llmRouting.sameProviderAsMain", { provider: label }) : label}
                  </option>
                );
              })}
            </optgroup>
            {hasUnconfiguredSelection ? (
              <option value={route.provider}>
                {t("api.schema.llmRouting.unconfiguredOption", {
                  provider: formatLlmProviderLabel(route.provider, t) || route.provider,
                })}
              </option>
            ) : null}
          </Select>
          <div className="llm-routing-flex-inline">
            <span className="llm-routing-flex-inline__label">Flex</span>
            <Switch
              aria-label={`${t(feature.title)} Flex`}
              checked={route.flex && supportsFlex}
              disabled={disabled || !supportsFlex}
              onChange={(event) => {
                const checked = event.target.checked;
                onPatchRoute({
                  flex: checked,
                  flexStandardFallback: checked ? route.flexStandardFallback : false,
                  isCustomFlex: !route.provider && checked !== inherited.flex,
                });
              }}
            />
          </div>
        </div>
      </div>

      {route.provider || (route.flex && supportsFlex) ? (
        <div className="llm-routing-feature-card__sub">
          {route.provider ? (
            <div className="llm-routing-feature-card__model-wrap">
              <span className="llm-routing-feature-card__sub-label">{t("api.schema.llmRouting.model")}</span>
              <EditableModelSelect
                disabled={disabled}
                id={`llm-routing-model-${feature.id}`}
                onChange={(value) => onPatchRoute({ model: value })}
                options={modelOptions}
                placeholder={
                  savedModelHint
                    ? t("api.schema.llmRouting.modelDefaultHint", { model: savedModelHint })
                    : t("api.schema.llmRouting.modelPlaceholder")
                }
                value={route.model}
              />
              <IconButton
                disabled={disabled || fetchPending}
                label={t("api.llm.fetchModels")}
                onClick={() => onFetchModels(route.provider)}
              >
                <RefreshCw aria-hidden className={`icon-button__icon${fetchPending ? " llm-routing-spin" : ""}`} />
              </IconButton>
            </div>
          ) : null}
          {route.flex && supportsFlex ? (
            <div className="llm-routing-flex-inline llm-routing-flex-inline--sub">
              <span className="llm-routing-flex-inline__label">{t("api.schema.llmRouting.flexStandardFallback")}</span>
              <FieldHelpTooltip
                id={`llm-routing-fallback-${feature.id}`}
                text={t("api.schema.llmRouting.flexStandardFallbackDesc")}
              />
              <Switch
                aria-label={`${t(feature.title)} ${t("api.schema.llmRouting.flexStandardFallback")}`}
                checked={route.flexStandardFallback}
                disabled={disabled}
                onChange={(event) =>
                  onPatchRoute({
                    flexStandardFallback: event.target.checked,
                    isCustomFlex:
                      !route.provider &&
                      (route.flex !== inherited.flex || event.target.checked !== inherited.flexStandardFallback),
                  })
                }
              />
            </div>
          ) : null}
          {missingKey ? (
            <span className="llm-routing-feature-card__warn">{t("api.schema.llmRouting.missingProviderKey")}</span>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
