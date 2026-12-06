import { useEffect, useState } from "react";
import { Check, Cpu, ExternalLink, Sparkles } from "lucide-react";

import {
  getOrderedLlmQuickPresetGroups,
  LOCAL_GGUF_PRESET,
  matchesLlmQuickPreset,
  type LlmQuickPreset,
  type LlmQuickPresetRegion,
} from "../../entities/config/llmQuickPresets";
import { openExternal } from "../../entities/files/repository";
import { useI18n } from "../../shared/i18n";
import { AsyncButton, Button } from "../../shared/ui";
import type { LocalGgufLlmPresetState } from "./hooks/useLocalGgufLlmPreset";
import "./LlmQuickPresets.css";

interface LlmQuickPresetsProps {
  activeBaseUrl: string;
  activeModel: string;
  activeProvider: string;
  disabled?: boolean;
  localGguf?: LocalGgufLlmPresetState;
  onApplyPreset: (preset: LlmQuickPreset) => void;
}

export function LlmQuickPresets({
  activeBaseUrl,
  activeModel,
  activeProvider,
  disabled = false,
  localGguf,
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

  const localStatusKey = localGguf?.loading
    ? "api.llm.localGguf.statusChecking"
    : localGguf?.running
      ? "api.llm.localGguf.statusRunning"
      : localGguf?.modelReady
        ? "api.llm.localGguf.statusReady"
        : "api.llm.localGguf.statusMissing";

  const localActionKey = localGguf?.starting
    ? "api.llm.localGguf.startingAction"
    : localGguf?.active && localGguf.running
      ? "api.llm.localGguf.activeAction"
      : "api.llm.localGguf.useAction";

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

      {localGguf?.visible ? (
        <div
          className="llm-local-gguf-card"
          data-selected={localGguf.active ? "true" : undefined}
          data-testid="llm-local-gguf-card"
        >
          <div className="llm-local-gguf-card__info">
            <div className="llm-local-gguf-card__title-row">
              <Cpu aria-hidden size={15} />
              <span className="llm-quick-preset-card__title">{t(LOCAL_GGUF_PRESET.titleKey)}</span>
              <span className="llm-quick-preset-card__badge">{t(LOCAL_GGUF_PRESET.badgeKey)}</span>
            </div>
            <p className="llm-quick-preset-card__desc">{t(LOCAL_GGUF_PRESET.descKey)}</p>
            <p className="llm-local-gguf-card__status">{t(localStatusKey)}</p>
          </div>

          <AsyncButton
            disabled={disabled || localGguf.starting || (!localGguf.modelReady && !localGguf.running)}
            icon={localGguf.active && localGguf.running ? <Check aria-hidden size={14} /> : undefined}
            loading={localGguf.starting}
            onClick={localGguf.enable}
            variant={localGguf.active ? "primary" : "default"}
          >
            {t(localActionKey)}
          </AsyncButton>
        </div>
      ) : null}
    </div>
  );
}
