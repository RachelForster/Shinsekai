import type { ReactNode } from "react";

import type { LlmRoutedFeature } from "../../../entities/config/llmRoutingSchema";
import type { LlmTierId, LlmTierPlan } from "../../../entities/config/llmTierSchema";
import { useI18n } from "../../../shared/i18n";
import { FieldHelpTooltip, Switch } from "../../../shared/ui";
import { LlmTierCard } from "./LlmTierCard";

interface LlmMainTierCardProps {
  disabled: boolean;
  flex: boolean;
  flexFallback: boolean;
  footer?: ReactNode;
  model: string;
  onFlexChange: (checked: boolean) => void;
  onFlexFallbackChange: (checked: boolean) => void;
  onMoveFeature: (feature: LlmRoutedFeature, tier: LlmTierId) => void;
  plan: LlmTierPlan;
  providerLabel: string;
  supportsFlex: boolean;
}

/** The main chat model: shown here, changed in the main settings. Only its Flex switches live here. */
export function LlmMainTierCard({
  disabled,
  flex,
  flexFallback,
  footer,
  model,
  onFlexChange,
  onFlexFallbackChange,
  onMoveFeature,
  plan,
  providerLabel,
  supportsFlex,
}: LlmMainTierCardProps) {
  const { t } = useI18n();

  return (
    <LlmTierCard
      controls={
        <>
          <strong className="llm-tier-card__main-provider">{providerLabel}</strong>
          {model ? <code className="llm-tier-card__main-model">{model}</code> : null}
          <div className="llm-routing-flex-inline">
            <span className="llm-routing-flex-inline__label">Flex</span>
            <FieldHelpTooltip id="llm-routing-main-flex-help" text={t("api.schema.llmRouting.mainFlexDesc")} />
            <Switch
              aria-label={t("api.schema.llmRouting.mainFlex")}
              checked={flex && supportsFlex}
              disabled={disabled || !supportsFlex}
              onChange={(event) => onFlexChange(event.target.checked)}
            />
          </div>
        </>
      }
      disabled={disabled}
      footer={footer}
      onMoveFeature={onMoveFeature}
      plan={plan}
      tier="main"
    >
      {flex && supportsFlex ? (
        <div className="llm-tier-card__sub">
          <div className="llm-routing-flex-inline llm-routing-flex-inline--sub">
            <span className="llm-routing-flex-inline__label">{t("api.schema.llmRouting.flexStandardFallback")}</span>
            <FieldHelpTooltip
              id="llm-routing-main-fallback-help"
              text={t("api.schema.llmRouting.flexStandardFallbackDesc")}
            />
            <Switch
              aria-label={t("api.schema.llmRouting.flexStandardFallback")}
              checked={flexFallback}
              disabled={disabled}
              onChange={(event) => onFlexFallbackChange(event.target.checked)}
            />
          </div>
        </div>
      ) : null}
      {!supportsFlex ? <span className="llm-tier-card__desc">{t("api.schema.llmRouting.flexUnsupported")}</span> : null}
    </LlmTierCard>
  );
}
