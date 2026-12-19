import { useState } from "react";
import { ChevronDown } from "lucide-react";

import { LLM_ROUTED_FEATURES, type LlmRoutedFeature } from "../../../entities/config/llmRoutingSchema";
import {
  LLM_TIER_IDS,
  LLM_TIER_LABELS,
  type LlmTierId,
  type LlmTierPlan,
} from "../../../entities/config/llmTierSchema";
import { useI18n } from "../../../shared/i18n";
import { SegmentedRadio } from "../../../shared/ui";

interface LlmTierDetailsProps {
  disabled: boolean;
  onMoveFeature: (feature: LlmRoutedFeature, tier: LlmTierId) => void;
  plan: LlmTierPlan;
}

/** Folded by default: one row per feature, choosing which of the four tiers it belongs to. */
export function LlmTierDetails({ disabled, onMoveFeature, plan }: LlmTierDetailsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const options = LLM_TIER_IDS.map((tier) => ({ label: t(LLM_TIER_LABELS[tier].title), value: tier }));

  return (
    <section className="llm-tier-details">
      <button
        aria-controls="llm-tier-details-list"
        aria-expanded={open}
        className="llm-tier-details__toggle"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span className="llm-tier-card__text">
          <strong className="llm-tier-card__title">{t("api.schema.llmRouting.detailsTitle")}</strong>
          <span className="llm-tier-card__desc">{t("api.schema.llmRouting.detailsDesc")}</span>
        </span>
        <ChevronDown aria-hidden className="llm-tier-details__chevron" size={18} />
      </button>
      {open ? (
        <div className="llm-tier-details__list" id="llm-tier-details-list">
          {LLM_ROUTED_FEATURES.map((feature) => (
            <div className="llm-tier-details__row" data-feature={feature.id} key={feature.id}>
              <span className="llm-tier-card__text">
                <span className="llm-tier-details__feature">{t(feature.title)}</span>
                <span className="llm-tier-card__desc">{t(feature.description)}</span>
              </span>
              <SegmentedRadio
                ariaLabel={t(feature.title)}
                className="llm-tier-details__choice"
                disabled={disabled}
                onChange={(tier) => onMoveFeature(feature.id, tier)}
                options={options}
                size="sm"
                value={plan.tierOf[feature.id]}
              />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
