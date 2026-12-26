import { useEffect, useState } from "react";

import { useI18n } from "../../../shared/i18n";
import { Button, SegmentedRadio } from "../../../shared/ui";

const PRESET_MINUTES = [1, 3, 5, 10] as const;
const MIN_INTERVAL_SEC = 30;
const MAX_INTERVAL_SEC = 86400;

export function clampProactiveIntervalSec(rawSec: number): number {
  if (!Number.isFinite(rawSec)) return 180;
  return Math.max(MIN_INTERVAL_SEC, Math.min(MAX_INTERVAL_SEC, Math.round(rawSec)));
}

export interface ImProactiveIntervalControlProps {
  applyMode?: "immediate" | "controlled";
  idPrefix: string;
  onChange: (intervalSec: number) => void;
  valueSec: number;
}

export function ImProactiveIntervalControl({
  applyMode = "immediate",
  idPrefix,
  onChange,
  valueSec,
}: ImProactiveIntervalControlProps) {
  const { t } = useI18n();
  const safeSec = clampProactiveIntervalSec(valueSec);
  const matchedPreset = PRESET_MINUTES.find((minutes) => minutes * 60 === safeSec);
  const [unit, setUnit] = useState<"sec" | "min">(() => (safeSec < 60 || safeSec % 60 !== 0 ? "sec" : "min"));
  const [rawValue, setRawValue] = useState<string>(() =>
    String(safeSec < 60 || safeSec % 60 !== 0 ? safeSec : safeSec / 60),
  );

  useEffect(() => {
    const useSec = safeSec < 60 || safeSec % 60 !== 0;
    setUnit(useSec ? "sec" : "min");
    setRawValue(String(useSec ? safeSec : safeSec / 60));
  }, [safeSec]);

  const toSeconds = (inputText: string, nextUnit: "sec" | "min"): number | null => {
    const parsed = Number(inputText.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return clampProactiveIntervalSec(nextUnit === "min" ? parsed * 60 : parsed);
  };

  const commit = (inputText = rawValue, nextUnit = unit) => {
    const nextSec = toSeconds(inputText, nextUnit);
    if (nextSec === null) return;
    setRawValue(String(nextUnit === "min" ? Math.round(nextSec / 60) : nextSec));
    if (nextSec !== safeSec) {
      onChange(nextSec);
    }
  };

  const handleUnitChange = (nextUnit: "sec" | "min") => {
    const parsed = Number(rawValue.trim());
    const currentSec =
      Number.isFinite(parsed) && parsed > 0
        ? clampProactiveIntervalSec(unit === "min" ? parsed * 60 : parsed)
        : safeSec;
    setUnit(nextUnit);
    const converted = nextUnit === "min" ? Math.max(1, Math.round(currentSec / 60)) : currentSec;
    const text = String(converted);
    setRawValue(text);
    if (applyMode === "controlled") {
      onChange(clampProactiveIntervalSec(nextUnit === "min" ? converted * 60 : converted));
    }
  };

  return (
    <div className="im-interval-control">
      <div className="im-interval-control__presets" role="group" aria-label={t("im.settings.proactiveInterval")}>
        {PRESET_MINUTES.map((minutes) => {
          const active = matchedPreset === minutes;
          return (
            <button
              aria-pressed={active}
              className="im-interval-control__preset-btn"
              data-active={active ? "true" : "false"}
              key={minutes}
              onClick={() => onChange(minutes * 60)}
              type="button"
            >
              {t("im.settings.proactiveIntervalMin", { minutes })}
            </button>
          );
        })}
      </div>

      <div className="im-interval-control__custom-row">
        <label className="im-interval-control__custom-label" htmlFor={`${idPrefix}-custom-interval`}>
          {t("im.settings.proactiveIntervalCustom")}
        </label>
        <input
          aria-label={t("im.settings.proactiveIntervalCustom")}
          className="im-interval-control__input"
          id={`${idPrefix}-custom-interval`}
          inputMode="numeric"
          max={unit === "min" ? 1440 : 86400}
          min={unit === "min" ? 1 : 30}
          onBlur={() => {
            if (applyMode === "immediate") commit();
          }}
          onChange={(event) => {
            const nextText = event.target.value;
            setRawValue(nextText);
            if (applyMode === "controlled") {
              const nextSec = toSeconds(nextText, unit);
              if (nextSec !== null) {
                onChange(nextSec);
              }
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
          type="number"
          value={rawValue}
        />
        <SegmentedRadio<"sec" | "min">
          ariaLabel={t("im.settings.proactiveInterval")}
          name={`${idPrefix}-interval-unit`}
          onChange={handleUnitChange}
          options={[
            { label: t("im.settings.proactiveIntervalSec"), value: "sec" },
            { label: t("im.settings.proactiveIntervalMinUnit"), value: "min" },
          ]}
          size="sm"
          value={unit}
        />
        {applyMode === "immediate" ? (
          <Button onClick={() => commit()} variant="ghost">
            {t("im.settings.proactiveIntervalApply")}
          </Button>
        ) : null}
      </div>
      <span className="im-interval-control__hint">{t("im.settings.proactiveIntervalRangeHint")}</span>
    </div>
  );
}
