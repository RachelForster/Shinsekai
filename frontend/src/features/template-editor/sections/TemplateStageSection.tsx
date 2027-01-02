import type { CSSProperties } from "react";

import { TRANSPARENT_BACKGROUND_NAME } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import { definePageSection, SegmentedRadio, Select, Switch, type PageSectionProps } from "../../../shared/ui";
import { templateVoiceLanguages } from "../templateFlow";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";

export function TemplateStageSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();

  return (
    <>
      <label className="template-side-field">
        <span className="template-side-field__label">{t("template.field.background")}</span>
        <Select
          multiple
          onChange={(event) => ctx.toggleSelectedBackground(event.currentTarget.value)}
          value={ctx.selectedBackgrounds}
        >
          {ctx.backgroundOptions.map((name) => (
            <option key={name} value={name}>
              {name === TRANSPARENT_BACKGROUND_NAME ? t("template.transparentBackground") : name}
            </option>
          ))}
        </Select>
      </label>

      {ctx.effects.length > 0 ? (
        <div className="template-side-field template-effect-section">
          <span className="template-side-field__label">{t("template.field.effectName")}</span>
          <div aria-label={t("template.field.effectName")} className="template-effect-grid" role="group">
            {ctx.effects.map((effect) => {
              const isSelected = ctx.selectedEffectNames.has(effect.name);
              return (
                <button
                  aria-pressed={isSelected}
                  className={`template-character-card${isSelected ? " template-character-card--selected" : ""}`}
                  key={effect.name}
                  onClick={() => ctx.toggleEffect(effect.name, !isSelected)}
                  style={{ "--template-character-color": effect.color || "#5b8def" } as CSSProperties}
                  title={effect.name}
                  type="button"
                >
                  <span aria-hidden className="template-character-card__dot" />
                  <span className="template-character-card__name">{effect.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="template-side-field" data-standalone-gpu="true">
        <div className="template-sprite-heading">
          <label className="template-side-field__label" htmlFor="template-use-cg">
            {t("template.field.useCg")}
          </label>
          <Switch checked={ctx.useCg} id="template-use-cg" onChange={(event) => ctx.setUseCg(event.target.checked)} />
        </div>
      </div>

      <div className="template-side-field">
        <span className="template-side-field__label">{t("template.field.voiceLanguage")}</span>
        <SegmentedRadio
          ariaLabel={t("template.field.voiceLanguage")}
          onChange={ctx.handleVoiceLanguageChange}
          options={templateVoiceLanguages.map((option) => ({
            label: t(option.labelKey),
            value: option.value,
          }))}
          size="sm"
          value={ctx.voiceLanguage}
          wrap
        />
      </div>
    </>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateStageSection,
  id: "stage",
  order: 10,
  slot: "sidebar",
});
