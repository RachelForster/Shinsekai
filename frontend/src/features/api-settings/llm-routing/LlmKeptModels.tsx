import { Trash2 } from "lucide-react";

import { LLM_ROUTED_FEATURES } from "../../../entities/config/llmRoutingSchema";
import {
  LLM_MODEL_TIERS,
  LLM_TIER_LABELS,
  type KeptLlmModel,
  type LlmModelTier,
} from "../../../entities/config/llmTierSchema";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import { IconButton, Select } from "../../../shared/ui";

interface LlmKeptModelsProps {
  disabled: boolean;
  kept: readonly KeptLlmModel[];
  onPlace: (index: number, tier: LlmModelTier) => void;
  onRemove: (index: number) => void;
  /** Shown as the model when a kept entry names a provider only. */
  savedModelOf: (provider: string) => string;
}

/** Saved models no tier uses: put one on a tier, or delete it. */
export function LlmKeptModels({ disabled, kept, onPlace, onRemove, savedModelOf }: LlmKeptModelsProps) {
  const { t } = useI18n();
  if (!kept.length) {
    return null;
  }

  return (
    <section
      aria-label={t("api.schema.llmRouting.keptTitle")}
      className="llm-kept-models"
      data-testid="llm-routing-kept-models"
    >
      <strong className="llm-tier-card__title">{t("api.schema.llmRouting.keptTitle")}</strong>
      <span className="llm-tier-card__desc">{t("api.schema.llmRouting.keptDesc")}</span>
      {kept.map(({ name, slot, usedBy }, index) => {
        const provider = slot.provider
          ? formatLlmProviderLabel(slot.provider, t) || slot.provider
          : t("api.schema.llmRouting.tierMain");
        const model = slot.model || (slot.provider ? savedModelOf(slot.provider) : "");
        const label = [name, provider, model].filter(Boolean).join(" · ");
        const features = LLM_ROUTED_FEATURES.filter((feature) => usedBy.includes(feature.id));
        return (
          <div className="llm-kept-models__row" key={`${index}:${label}`}>
            <span className="llm-tier-card__text">
              <span className="llm-tier-details__feature">
                {label}
                {slot.flex ? " · Flex" : ""}
                {slot.apiKey ? ` · ${t("api.schema.llmRouting.keptOwnKey")}` : ""}
              </span>
              {features.length ? (
                <span className="llm-tier-card__desc">
                  {t("api.schema.llmRouting.keptUsedBy", {
                    features: features
                      .map((feature) => t(feature.title))
                      .join(t("api.schema.llmRouting.listSeparator")),
                  })}
                </span>
              ) : null}
            </span>
            <Select
              aria-label={t("api.schema.llmRouting.keptPlaceLabel", { model: label })}
              className="llm-kept-models__place"
              disabled={disabled}
              onChange={(event) => onPlace(index, event.target.value as LlmModelTier)}
              value=""
            >
              <option disabled value="">
                {t("api.schema.llmRouting.keptPlace")}
              </option>
              {LLM_MODEL_TIERS.map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {t(LLM_TIER_LABELS[tier.id].title)}
                </option>
              ))}
            </Select>
            <IconButton
              disabled={disabled}
              label={t("api.schema.llmRouting.keptRemove", { model: label })}
              onClick={() => onRemove(index)}
            >
              <Trash2 aria-hidden className="icon-button__icon" />
            </IconButton>
          </div>
        );
      })}
    </section>
  );
}
