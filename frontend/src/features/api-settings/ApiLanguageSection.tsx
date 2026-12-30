import type { SystemConfig } from "../../entities/config/types";
import { UI_LANGUAGE_OPTIONS } from "../../shared/constants";
import { useI18n } from "../../shared/i18n";
import { AppearancePicker, Select } from "../../shared/ui";
import { normalizeUiLanguage, type UiLanguage } from "./apiSettingsUtils";

interface ApiLanguageSectionProps {
  disabled: boolean;
  id?: string;
  onChange: (language: UiLanguage) => void;
  systemDraft: SystemConfig;
}

export function ApiLanguageSection({ disabled, id, onChange, systemDraft }: ApiLanguageSectionProps) {
  const { t } = useI18n();

  return (
    <details className="section schema-section page-section-anchor" id={id} open>
      <summary className="schema-section__summary">{t("api.language.title")}</summary>
      <div className="form-grid form-grid--two">
        <label className="field-row">
          <span className="field-row__label">{t("api.language.field")}</span>
          <span className="field-row__control">
            <Select
              disabled={disabled}
              onChange={(e) => onChange(normalizeUiLanguage(e.target.value as UiLanguage))}
              value={systemDraft.ui_language}
            >
              {UI_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </span>
        </label>
        <div className="field-row">
          <span className="field-row__label">{t("appearance.title")}</span>
          <div className="field-row__control">
            <AppearancePicker />
          </div>
        </div>
      </div>
    </details>
  );
}
