import { RotateCcw } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { useI18n } from "../../../../shared/i18n";
import { Select, Switch, TextInput } from "../../../../shared/ui";
import { ColorPickerPopover } from "./ColorPickerPopover";
import {
  BORDER_RADIUS_PRESETS,
  BOX_SHADOW_PRESETS,
  FONT_PRESETS,
  TEXT_SHADOW_PRESETS,
  buildSurfaceBackground,
  formatColorAlpha,
  parseColorAlpha,
  parseSurfaceBackground,
} from "./colorFormat";

function FieldHeader({
  label,
  onClear,
  showClear = false,
}: {
  label: string;
  onClear?: () => void;
  showClear?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="chat-theme-customizer__field-head">
      <span>{label}</span>
      {onClear && showClear ? (
        <button className="chat-theme-customizer__clear-btn" onClick={onClear} type="button">
          <RotateCcw aria-hidden size={11} />
          <span>{t("chat.theme.customizer.clearOverride")}</span>
        </button>
      ) : null}
    </div>
  );
}

export function ColorAlphaField({
  allowAlpha = true,
  fallback = "#ffffff",
  label,
  onChange,
  onClear,
  placeholder,
  value = "",
}: {
  allowAlpha?: boolean;
  fallback?: string;
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
  value?: string;
}) {
  const { t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const swatchRef = useRef<HTMLButtonElement | null>(null);
  const parsed = parseColorAlpha(value, fallback);
  const alphaPct = Math.round(parsed.alpha * 100);
  const swatchDisplay = allowAlpha ? formatColorAlpha(parsed.hex, parsed.alpha) : parsed.hex;
  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div className="chat-theme-customizer__field">
      <FieldHeader label={label} onClear={onClear} showClear={Boolean(value.trim())} />
      <span className="chat-theme-customizer__color-control">
        <button
          aria-expanded={pickerOpen}
          aria-haspopup="dialog"
          aria-label={t("chat.theme.customizer.colorPickerOpen", { label })}
          className="chat-theme-customizer__color-swatch"
          onClick={() => setPickerOpen((prev) => !prev)}
          ref={swatchRef}
          type="button"
        >
          <span
            aria-hidden
            className="chat-theme-customizer__color-swatch-fill"
            style={{ backgroundColor: swatchDisplay }}
          />
        </button>
        <input
          aria-label={`${label} color`}
          className="visually-hidden"
          onChange={(event) => {
            const nextHex = event.target.value;
            onChange(allowAlpha && parsed.valid ? formatColorAlpha(nextHex, parsed.alpha) : nextHex);
          }}
          tabIndex={-1}
          type="color"
          value={parsed.hex}
        />
        <TextInput
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? fallback}
          value={value}
        />
      </span>
      <ColorPickerPopover
        allowAlpha={allowAlpha}
        alpha={parsed.alpha}
        anchorRef={swatchRef}
        fallback={fallback}
        hex={parsed.hex}
        label={label}
        onChange={(nextHex, nextAlpha) => onChange(allowAlpha ? formatColorAlpha(nextHex, nextAlpha) : nextHex)}
        onClose={() => setPickerOpen(false)}
        open={pickerOpen}
        rawValue={value}
      />
      {allowAlpha ? (
        <span className="chat-theme-customizer__alpha-row">
          <span className="chat-theme-customizer__alpha-label">{t("chat.theme.customizer.opacityLabel")}</span>
          <input
            aria-label={`${label} ${t("chat.theme.customizer.opacityLabel")}`}
            max={1}
            min={0}
            onChange={(event) => onChange(formatColorAlpha(parsed.hex, Number(event.target.value)))}
            onPointerDown={clearSelection}
            step={0.05}
            type="range"
            value={parsed.alpha}
          />
          <output>{alphaPct}%</output>
        </span>
      ) : null}
    </div>
  );
}

export function SurfaceBackgroundField({
  fallback = "rgba(18, 22, 32, 0.86)",
  label,
  onChange,
  onClear,
  value = "",
}: {
  fallback?: string;
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  value?: string;
}) {
  const { t } = useI18n();
  const parsed = parseSurfaceBackground(value || fallback);
  const hasValue = Boolean(value.trim());

  const updateSurface = (patch: Partial<typeof parsed>) => {
    onChange(buildSurfaceBackground({ ...parsed, ...patch }));
  };

  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--full chat-theme-customizer__surface-box">
      <div className="chat-theme-customizer__field-head">
        <span>{label}</span>
        <div className="chat-theme-customizer__surface-tools">
          <div className="chat-theme-customizer__mode-pills" role="group">
            {(
              [
                { id: "solid", label: t("chat.theme.customizer.surfaceSolid") },
                { id: "gradient", label: t("chat.theme.customizer.surfaceGradient") },
                { id: "custom", label: t("chat.theme.customizer.surfaceCustom") },
              ] as const
            ).map((item) => (
              <button
                aria-pressed={parsed.mode === item.id}
                className={`chat-theme-customizer__pill-btn${parsed.mode === item.id ? " is-active" : ""}`}
                key={item.id}
                onClick={() => {
                  if (item.id === parsed.mode) {
                    return;
                  }
                  if (item.id === "solid") {
                    updateSurface({ mode: "solid", solid: parsed.solid });
                  } else if (item.id === "gradient") {
                    updateSurface({ mode: "gradient", start: parsed.solid });
                  } else {
                    updateSurface({ mode: "custom", raw: value || parsed.solid });
                  }
                }}
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>
          {onClear && hasValue ? (
            <button className="chat-theme-customizer__clear-btn" onClick={onClear} type="button">
              <RotateCcw aria-hidden size={11} />
              <span>{t("chat.theme.customizer.clearOverride")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {parsed.mode === "solid" ? (
        <ColorAlphaField
          fallback={parseColorAlpha(fallback).hex}
          label={`${label} · ${t("chat.theme.customizer.surfaceSolid")}`}
          onChange={(solid) => updateSurface({ mode: "solid", solid })}
          placeholder={fallback}
          value={hasValue ? parsed.solid : ""}
        />
      ) : null}

      {parsed.mode === "gradient" ? (
        <div className="chat-theme-customizer__gradient-grid">
          <ColorAlphaField
            fallback="#1e263a"
            label={t("chat.theme.customizer.gradientStart")}
            onChange={(start) => updateSurface({ mode: "gradient", start })}
            value={parsed.start}
          />
          <ColorAlphaField
            fallback="#0a0e18"
            label={t("chat.theme.customizer.gradientEnd")}
            onChange={(end) => updateSurface({ mode: "gradient", end })}
            value={parsed.end}
          />
          <RangeField
            label={t("chat.theme.customizer.gradientAngle")}
            max={360}
            min={0}
            onChange={(angle) => updateSurface({ mode: "gradient", angle })}
            step={5}
            suffix="°"
            value={parsed.angle}
          />
        </div>
      ) : null}

      {parsed.mode === "custom" ? (
        <TextInput
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
          placeholder="color-mix(...) / linear-gradient(...)"
          value={value}
        />
      ) : null}
    </div>
  );
}

export function RadiusPresetField({
  label,
  onChange,
  onClear,
  placeholder = "10px",
  value = "",
}: {
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
  value?: string;
}) {
  return (
    <div className="chat-theme-customizer__field">
      <FieldHeader label={label} onClear={onClear} showClear={Boolean(value.trim())} />
      <TextInput
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      <div className="chat-theme-customizer__preset-row">
        {BORDER_RADIUS_PRESETS.map((preset) => (
          <button
            className={`chat-theme-customizer__preset-chip${value.trim() === preset ? " is-active" : ""}`}
            key={preset}
            onClick={() => onChange(preset)}
            type="button"
          >
            {preset}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ShadowPresetField({
  kind,
  label,
  onChange,
  onClear,
  value = "",
}: {
  kind: "box" | "text";
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  value?: string;
}) {
  const { t } = useI18n();
  const presets = kind === "box" ? BOX_SHADOW_PRESETS : TEXT_SHADOW_PRESETS;
  const trimmed = value.trim();
  const matched = presets.find((item) => item.value === trimmed);
  const selectValue = !trimmed ? "__default__" : matched ? matched.value : "__custom__";

  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--full">
      <FieldHeader label={label} onClear={onClear} showClear={Boolean(trimmed)} />
      <div className="chat-theme-customizer__dual-row">
        <Select
          aria-label={`${label} preset`}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "__default__") {
              onClear?.();
            } else if (next !== "__custom__") {
              onChange(next);
            }
          }}
          value={selectValue}
        >
          <option value="__default__">{t("chat.theme.customizer.followThemeValue")}</option>
          {presets.map((item) => (
            <option key={item.id} value={item.value}>
              {item.id === "none" ? t("chat.theme.customizer.sheenNone") : `${item.id} · ${item.value.slice(0, 26)}`}
            </option>
          ))}
          <option value="__custom__">{t("chat.theme.customizer.presetCustom")}</option>
        </Select>
        <TextInput
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0 12px 28px rgba(0, 0, 0, 0.35)"
          value={value}
        />
      </div>
    </div>
  );
}

export function FontFamilyField({
  customFamilies = [],
  label,
  onChange,
  onClear,
  value = "",
}: {
  customFamilies?: string[];
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  value?: string;
}) {
  const { t } = useI18n();
  const trimmed = value.trim();
  const dynamicPresets = customFamilies
    .filter(Boolean)
    .map((family) => ({ id: `font-${family}`, label: family, value: `"${family}", sans-serif` }));
  const allOptions = [
    ...dynamicPresets,
    ...FONT_PRESETS.map((item) => ({
      id: item.id,
      label: item.value.split(",")[0].replaceAll('"', ""),
      value: item.value,
    })),
  ];
  const matched = allOptions.find((item) => item.value === trimmed || trimmed === item.label);
  const selectValue = !trimmed ? "__default__" : matched ? matched.value : "__custom__";

  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--full">
      <FieldHeader label={label} onClear={onClear} showClear={Boolean(trimmed)} />
      <div className="chat-theme-customizer__dual-row">
        <Select
          aria-label={`${label} preset`}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "__default__") {
              onClear?.();
            } else if (next !== "__custom__") {
              onChange(next);
            }
          }}
          value={selectValue}
        >
          <option value="__default__">{t("chat.theme.customizer.followThemeValue")}</option>
          {allOptions.map((item) => (
            <option key={item.id} value={item.value}>
              {item.label}
            </option>
          ))}
          <option value="__custom__">{t("chat.theme.customizer.presetCustom")}</option>
        </Select>
        <TextInput
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
          placeholder={FONT_PRESETS[0].value}
          value={value}
        />
      </div>
    </div>
  );
}

export function RangeField({
  isOverridden = false,
  label,
  max,
  min,
  onChange,
  onClear,
  step = 1,
  suffix = "",
  value,
}: {
  isOverridden?: boolean;
  label: string;
  max: number;
  min: number;
  onChange: (value: number) => void;
  onClear?: () => void;
  step?: number;
  suffix?: string;
  value: number;
}) {
  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--range">
      <FieldHeader label={label} onClear={onClear} showClear={isOverridden} />
      <span className="chat-theme-customizer__range-control">
        <input
          aria-label={label}
          max={max}
          min={min}
          onChange={(event) => onChange(Number(event.target.value))}
          onPointerDown={() => window.getSelection()?.removeAllRanges()}
          step={step}
          type="range"
          value={value}
        />
        <output>
          {value}
          {suffix}
        </output>
      </span>
    </div>
  );
}

export function SelectField({
  children,
  label,
  onChange,
  onClear,
  showClear = false,
  value,
}: {
  children: ReactNode;
  label: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  showClear?: boolean;
  value: string;
}) {
  return (
    <div className="chat-theme-customizer__field">
      <FieldHeader label={label} onClear={onClear} showClear={showClear} />
      <Select aria-label={label} onChange={(event) => onChange(event.target.value)} value={value}>
        {children}
      </Select>
    </div>
  );
}

export function ToggleField({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--toggle">
      <Switch checked={checked} onChange={(event) => onChange(event.target.checked)}>
        {label}
      </Switch>
    </div>
  );
}
