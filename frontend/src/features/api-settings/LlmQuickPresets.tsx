import { useEffect, useState } from "react";
import { Check, ChevronRight, ExternalLink, Sparkles } from "lucide-react";

import {
  getOrderedLlmQuickPresetGroups,
  matchesLlmQuickPreset,
  type LlmQuickPreset,
  type LlmQuickPresetRegion,
} from "../../entities/config/llmQuickPresets";
import { openExternal } from "../../entities/files/repository";
import { useI18n } from "../../shared/i18n";
import { Button, Dialog } from "../../shared/ui";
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
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setRegion(defaultRegion);
  }, [defaultRegion]);

  const activeGroup = orderedGroups.find((group) => group.id === region) ?? orderedGroups[0];

  const handleApply = (preset: LlmQuickPreset) => {
    onApplyPreset(preset);
    setOpen(false);
  };

  return (
    <>
      <div className="llm-quick-presets-trigger-row">
        <button className="llm-quick-presets-trigger" disabled={disabled} onClick={() => setOpen(true)} type="button">
          <Sparkles aria-hidden size={14} />
          <span>{t("api.llm.quickPresets.trigger")}</span>
          <ChevronRight aria-hidden size={14} />
        </button>
      </div>

      <Dialog
        className="llm-quick-presets-dialog"
        closeLabel={t("common.close")}
        closeOnBackdrop
        onClose={() => setOpen(false)}
        open={open}
        title={t("api.llm.quickPresets.title")}
      >
        <div className="llm-quick-presets-dialog__content" data-testid="llm-quick-presets">
          <div className="llm-quick-presets__header">
            <p className="llm-quick-presets__subtitle">{t("api.llm.quickPresets.subtitle")}</p>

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
                      onClick={() => handleApply(preset)}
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
      </Dialog>
    </>
  );
}
