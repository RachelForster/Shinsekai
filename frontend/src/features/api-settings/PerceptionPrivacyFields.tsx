import { useEffect, useState } from "react";

import type { ApiConfig } from "../../entities/config/types";
import { useI18n } from "../../shared/i18n";
import { Switch, TextArea } from "../../shared/ui";

interface PerceptionPrivacyFieldsProps {
  disabled: boolean;
  draft: ApiConfig;
  onPatch: (changes: Partial<ApiConfig>) => void;
}

function parseRules(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Limits on what screen perception may read beyond the shared stream itself. */
export function PerceptionPrivacyFields({ disabled, draft, onPatch }: PerceptionPrivacyFieldsProps) {
  const { t } = useI18n();
  const savedRules = (draft.perception_excluded_windows ?? []).join("\n");
  // Keep the text as typed (blank lines included) while the saved list stays clean.
  const [rulesText, setRulesText] = useState(savedRules);
  useEffect(() => {
    setRulesText((current) => (parseRules(current).join("\n") === savedRules ? current : savedRules));
  }, [savedRules]);

  return (
    <div className="perception-settings__privacy">
      <h3 className="perception-settings__group-title">{t("api.perception.privacyTitle")}</h3>
      <div className="perception-settings__toggles">
        <Switch
          aria-describedby="perception-cursor-reading-help"
          checked={draft.perception_cursor_reading_enabled === true}
          className="perception-settings__toggle"
          disabled={disabled}
          id="perception-cursor-reading-enabled"
          onChange={(event) => onPatch({ perception_cursor_reading_enabled: event.currentTarget.checked })}
        >
          {t("api.perception.cursorReadingEnabled")}
        </Switch>
      </div>
      <p className="perception-settings__hint" id="perception-cursor-reading-help">
        {t("api.perception.cursorReadingHelp")}
      </p>
      <label className="field-row" htmlFor="perception-excluded-windows">
        <span className="field-row__label">{t("api.perception.excludedWindows")}</span>
        <span className="field-row__control">
          <TextArea
            aria-describedby="perception-excluded-windows-help"
            disabled={disabled}
            id="perception-excluded-windows"
            onChange={(event) => {
              const text = event.currentTarget.value;
              setRulesText(text);
              onPatch({ perception_excluded_windows: parseRules(text) });
            }}
            placeholder={t("api.perception.excludedWindowsPlaceholder")}
            rows={3}
            spellCheck={false}
            value={rulesText}
          />
        </span>
      </label>
      <p className="perception-settings__hint" id="perception-excluded-windows-help">
        {t("api.perception.excludedWindowsHelp")}
      </p>
    </div>
  );
}
