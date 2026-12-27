import { useState } from "react";
import { Check } from "lucide-react";

import { UI_LANGUAGE_OPTIONS } from "../../shared/constants";
import { useI18n } from "../../shared/i18n";
import { BottomSheet, BottomSheetAction } from "../../shared/ui";
import { normalizeUiLanguage, type UiLanguage } from "../api-settings/apiSettingsUtils";
import { MobileSetupCard, MobileSetupRow } from "../chat-workspace/MobileSetupChrome";

interface MobileLanguageRowProps {
  disabled: boolean;
  onChange: (language: UiLanguage) => void;
  value: UiLanguage;
}

/** The guide's language, chosen from a sheet as in the Settings tab. */
export function MobileLanguageRow({ disabled, onChange, value }: MobileLanguageRowProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <>
      <MobileSetupCard>
        <MobileSetupRow
          disabled={disabled}
          label={t("onboarding.mobile.language")}
          onClick={() => setOpen(true)}
          value={UI_LANGUAGE_OPTIONS.find((option) => option.value === value)?.label}
        />
      </MobileSetupCard>
      <BottomSheet
        closeLabel={t("settingsHub.closeSheet")}
        onClose={() => setOpen(false)}
        open={open}
        title={t("onboarding.mobile.language")}
      >
        {UI_LANGUAGE_OPTIONS.map((option) => (
          <BottomSheetAction
            icon={option.value === value ? <Check /> : <span />}
            key={option.value}
            label={option.label}
            onClick={() => {
              setOpen(false);
              if (option.value !== value) {
                onChange(normalizeUiLanguage(option.value));
              }
            }}
            selected={option.value === value}
          />
        ))}
      </BottomSheet>
    </>
  );
}
