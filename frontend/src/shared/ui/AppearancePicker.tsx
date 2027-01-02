import { useId, type CSSProperties } from "react";

import { useI18n, type MessageKey } from "../i18n";
import { themeColorIn } from "../theme/appTheme";
import { applyColorScheme, COLOR_SCHEMES, type ColorScheme, type ColorSchemeChoice } from "../theme/colorScheme";
import { useColorSchemeChoice } from "../theme/useColorScheme";
import "./AppearancePicker.css";

export const APPEARANCE_LABEL_KEYS = {
  clock: "appearance.clock",
  dark: "appearance.dark",
  dusk: "appearance.dusk",
  light: "appearance.light",
  system: "appearance.system",
} as const satisfies Record<ColorSchemeChoice, MessageKey>;

const AUTOMATIC_CHOICES = [
  { choice: "system", hintKey: "appearance.systemHint" },
  { choice: "clock", hintKey: "appearance.clockHint" },
] as const satisfies ReadonlyArray<{ choice: ColorSchemeChoice; hintKey: MessageKey }>;

/** A page of the app in miniature, painted in that scheme whichever one is on. */
function SchemePicture({ scheme }: { scheme: ColorScheme }) {
  const accent = { "--theme-accent": themeColorIn(scheme === "dusk") } as CSSProperties;
  return (
    <span aria-hidden className="appearance-picker__picture" data-scheme={scheme} style={accent}>
      <span className="appearance-picker__picture-title" />
      <span className="appearance-picker__picture-card" />
      <span className="appearance-picker__picture-card" />
      <span className="appearance-picker__picture-button" />
    </span>
  );
}

/** Light, dusk or dark for good, or one of them picked by the device's setting or by the time of day. */
export function AppearancePicker() {
  const { t } = useI18n();
  const name = useId();
  const current = useColorSchemeChoice();
  const radio = (choice: ColorSchemeChoice) => (
    <input
      checked={current === choice}
      className="appearance-picker__input"
      name={name}
      onChange={() => applyColorScheme(choice)}
      type="radio"
      value={choice}
    />
  );

  return (
    <div aria-label={t("appearance.title")} className="appearance-picker" role="radiogroup">
      <div className="appearance-picker__schemes">
        {COLOR_SCHEMES.map((scheme) => (
          <label className="appearance-picker__scheme" key={scheme}>
            {radio(scheme)}
            <SchemePicture scheme={scheme} />
            <span className="appearance-picker__label">{t(APPEARANCE_LABEL_KEYS[scheme])}</span>
          </label>
        ))}
      </div>
      <div className="appearance-picker__automatic">
        <span className="appearance-picker__heading">{t("appearance.automatic")}</span>
        {AUTOMATIC_CHOICES.map(({ choice, hintKey }) => (
          <label className="appearance-picker__row" key={choice}>
            {radio(choice)}
            <span className="appearance-picker__row-text">
              <span className="appearance-picker__label">{t(APPEARANCE_LABEL_KEYS[choice])}</span>
              <span className="appearance-picker__hint">{t(hintKey)}</span>
            </span>
            <span aria-hidden className="appearance-picker__dot" />
          </label>
        ))}
      </div>
    </div>
  );
}
