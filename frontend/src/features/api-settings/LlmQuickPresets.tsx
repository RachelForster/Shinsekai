import { useEffect, useState } from "react";
import { Check, ExternalLink, Sparkles } from "lucide-react";

import {
  getOrderedLlmQuickPresetGroups,
  matchesLlmQuickPreset,
  type LlmQuickPreset,
  type LlmQuickPresetRegion,
} from "../../entities/config/llmQuickPresets";
import { openExternal } from "../../entities/files/repository";
import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import "./LlmQuickPresets.css";

interface LlmQuickPresetsProps {
  activeBaseUrl: string;
  activeModel: string;
  activeProvider: string;
  disabled?: boolean;
  onApplyPreset: (preset: LlmQuickPreset) => void;
}

export function LlmQuickPresets({
  activeBaseUrl,
  activeModel,
  activeProvider,
  disabled = false,
  onApplyPreset,
}: LlmQuickPresetsProps) {
  const { language, t } = useI18n();
  const orderedGroups = getOrderedLlmQuickPresetGroups(language);
  const defaultRegion = orderedGroups[0]?.id ?? "cn";
  const [region, setRegion] = useState<LlmQuickPresetRegion>(defaultRegion);

  useEffect(() => {
    setRegion(defaultRegion);
  }, [defaultRegion]);

  const activeGroup = orderedGroups.find((group) => group.id === region) ?? orderedGroups[0];

  return (
    <div className="llm-quick-presets" data-testid="llm-quick-presets">
      <div className="llm-quick-presets__header">
        <div className="llm-quick-presets__title-group">
          <h4 className="llm-quick-presets__title">{t("api.llm.quickPresets.title")}</h4>
          <p className="llm-quick-presets__subtitle">{t("api.llm.quickPresets.subtitle")}</p>
        </div>

        <div aria-label={t("api.llm.quickPresets.regionAria")} className="llm-quick-presets__regions" role="group">
          {orderedGroups.map((group) => (
            <button
              aria-pressed={activeGroup.id === group.id}
              className="llm-quick-presets__region-tab"
              disabled={disabled}
              key={group.id}
              onClick={() => setRegion(group.id)}
              type="button"
            >
              {t(group.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="llm-quick-presets__grid">
        {activeGroup.presets.map((preset) => {
          const selected = matchesLlmQuickPreset(preset, {
            baseUrl: activeBaseUrl,
            model: activeModel,
            provider: activeProvider,
          });
          return (
            <div className="llm-quick-preset-card" data-selected={selected ? "true" : undefined} key={preset.id}>
              <div className="llm-quick-preset-card__top">
                <div className="llm-quick-preset-card__title-row">
                  <span className="llm-quick-preset-card__title">{t(preset.titleKey)}</span>
                  <span className="llm-quick-preset-card__badge">{t(preset.badgeKey)}</span>
                </div>
                <p className="llm-quick-preset-card__desc">{t(preset.descKey)}</p>
                <code className="llm-quick-preset-card__model" title={preset.model}>
                  {preset.model}
                </code>
              </div>

              <div className="llm-quick-preset-card__actions">
                <Button
                  disabled={disabled}
                  icon={selected ? <Check aria-hidden size={14} /> : <Sparkles aria-hidden size={14} />}
                  onClick={() => onApplyPreset(preset)}
                  variant={selected ? "primary" : "default"}
                >
                  {t(selected ? "api.llm.quickPresets.applied" : "api.llm.quickPresets.apply")}
                </Button>
                {preset.docsUrl ? (
                  <Button
                    disabled={disabled}
                    icon={<ExternalLink aria-hidden size={14} />}
                    onClick={() => void openExternal(preset.docsUrl!)}
                    variant="ghost"
                  >
                    {t("api.llm.quickPresets.getKey")}
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
