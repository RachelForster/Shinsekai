import type { ReactNode } from "react";
import { Dumbbell, Leaf, MessageCircle, X, Zap } from "lucide-react";

import { LLM_ROUTED_FEATURES, type LlmRoutedFeature } from "../../../entities/config/llmRoutingSchema";
import {
  LLM_TIER_LABELS,
  tierFeatures,
  type LlmTierId,
  type LlmTierPlan,
} from "../../../entities/config/llmTierSchema";
import { useI18n } from "../../../shared/i18n";
import { Select } from "../../../shared/ui";
import "./LlmTierCard.css";

const TIER_ICONS: Record<LlmTierId, typeof Zap> = {
  main: MessageCircle,
  tier_fast: Zap,
  tier_save: Leaf,
  tier_strong: Dumbbell,
};

interface LlmTierCardProps {
  /** Settings shown between the header and the features. */
  children?: ReactNode;
  /** The tier's model, at the right of the header. */
  controls: ReactNode;
  disabled: boolean;
  /** Settings of one of its features, shown last. */
  footer?: ReactNode;
  onMoveFeature: (feature: LlmRoutedFeature, tier: LlmTierId) => void;
  plan: LlmTierPlan;
  tier: LlmTierId;
}

/** One tier: what it is for, its model, and the features it holds. */
export function LlmTierCard({ children, controls, disabled, footer, onMoveFeature, plan, tier }: LlmTierCardProps) {
  const { t } = useI18n();
  const Icon = TIER_ICONS[tier];
  const title = t(LLM_TIER_LABELS[tier].title);
  const held = tierFeatures(plan, tier);
  const mainTitle = t(LLM_TIER_LABELS.main.title);

  return (
    <section aria-label={title} className="llm-tier-card" data-tier={tier}>
      <div className="llm-tier-card__header">
        <span className="llm-tier-card__icon">
          <Icon aria-hidden size={16} />
        </span>
        <div className="llm-tier-card__text">
          <strong className="llm-tier-card__title">{title}</strong>
          <span className="llm-tier-card__desc">{t(LLM_TIER_LABELS[tier].description)}</span>
        </div>
        <div className="llm-tier-card__controls">{controls}</div>
      </div>
      {children}
      <div className="llm-tier-card__features">
        <span className="llm-tier-card__label">{t("api.schema.llmRouting.tierFeatures")}</span>
        {held.length ? (
          <ul className="llm-tier-card__chips">
            {LLM_ROUTED_FEATURES.filter((feature) => held.includes(feature.id)).map((feature) => (
              <li className="llm-tier-card__chip" data-feature={feature.id} key={feature.id}>
                <span title={t(feature.description)}>{t(feature.title)}</span>
                {tier === "main" ? null : (
                  <button
                    aria-label={t("api.schema.llmRouting.moveFeatureToMain", {
                      feature: t(feature.title),
                      tier: mainTitle,
                    })}
                    className="llm-tier-card__chip-remove"
                    disabled={disabled}
                    onClick={() => onMoveFeature(feature.id, "main")}
                    type="button"
                  >
                    <X aria-hidden size={12} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <span className="llm-tier-card__desc">{t("api.schema.llmRouting.tierNoFeatures")}</span>
        )}
        {held.length < LLM_ROUTED_FEATURES.length ? (
          <Select
            aria-label={t("api.schema.llmRouting.moveFeatureHereLabel", { tier: title })}
            className="llm-tier-card__move"
            disabled={disabled}
            onChange={(event) => onMoveFeature(event.target.value as LlmRoutedFeature, tier)}
            value=""
          >
            <option disabled value="">
              {t("api.schema.llmRouting.moveFeatureHere")}
            </option>
            {LLM_ROUTED_FEATURES.filter((feature) => !held.includes(feature.id)).map((feature) => (
              <option key={feature.id} value={feature.id}>
                {t("api.schema.llmRouting.moveFeatureOption", {
                  feature: t(feature.title),
                  tier: t(LLM_TIER_LABELS[plan.tierOf[feature.id]].title),
                })}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {footer}
    </section>
  );
}
