import type { ChangeEvent } from "react";

import type { VisualFraming } from "../../../../modules/character-visual";
import { useI18n } from "../../../../shared/i18n";
import { Select, Switch } from "../../../../shared/ui";
import type { ChatStageSprite } from "../../chatState";
import {
  chatStageDialogFillGradientDirections,
  chatStageDialogFillGradientModes,
  clampRuntimeNumber,
  runtimeDialogFillOpacityMax,
  runtimeDialogFillOpacityMin,
  runtimeDialogFillOpacityStep,
  runtimeDialogOpacityMax,
  runtimeDialogOpacityMin,
  runtimeDialogOpacityStep,
  runtimeDialogScaleMax,
  runtimeDialogScaleMin,
  runtimeDialogScaleStep,
  runtimeDialogWidthPctDefault,
  runtimeDialogWidthPctMax,
  runtimeDialogWidthPctMin,
  runtimeDialogWidthPctStep,
  runtimeSpriteDefaultScaleKey,
  runtimeSpriteFramingKey,
  runtimeSpriteKey,
  runtimeSpriteLabel,
  runtimeSpriteOffsetMax,
  runtimeSpriteOffsetMin,
  runtimeSpriteOffsetStep,
  runtimeSpriteScaleMax,
  runtimeSpriteScaleMin,
  runtimeSpriteScaleStep,
  runtimeWindowScaleMax,
  runtimeWindowScaleMin,
  runtimeWindowScaleStep,
  type ChatStageDialogFillConfig,
  type ChatStageDialogFillGradientDirection,
  type ChatStageDialogFillGradientMode,
  type ChatStageDialogFillPatch,
} from "../../runtimeConfig";
import { SpriteFramingControl } from "../SpriteFramingControl";

const dialogFillGradientModeOptions: Array<{
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  value: ChatStageDialogFillGradientMode;
}> = [
  { labelKey: "chat.config.dialogFillGradientSingle", value: "single" },
  { labelKey: "chat.config.dialogFillGradientDual", value: "dual" },
];

const dialogFillGradientDirectionOptions: Array<{
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  value: ChatStageDialogFillGradientDirection;
}> = [
  { labelKey: "chat.config.dialogFillGradientToBottom", value: "to-bottom" },
  { labelKey: "chat.config.dialogFillGradientToTop", value: "to-top" },
];

export interface ChatConfigLayoutSpriteSectionsProps {
  dialogFill: ChatStageDialogFillConfig;
  dialogOpacity: number;
  dialogScale: number;
  dialogWidthPct: number | null;
  onDialogFillChange: (patch: ChatStageDialogFillPatch) => void;
  onDialogOpacityChange: (value: number) => void;
  onDialogScaleChange: (value: number) => void;
  onDialogWidthPctChange: (value: number | null) => void;
  onSpriteFramingChange: (spriteKey: string, value: VisualFraming) => void;
  onSpriteOffsetXChange: (value: number) => void;
  onSpriteOffsetYChange: (value: number) => void;
  onSpriteScaleChange: (spriteKey: string, value: number) => void;
  onWindowScaleChange: (value: number) => void;
  spriteFramings: Record<string, VisualFraming>;
  spriteOffsetX: number;
  spriteOffsetY: number;
  sprites: ChatStageSprite[];
  spriteScales: Record<string, number>;
  windowScale: number;
}

export function ChatConfigLayoutSpriteSections({
  dialogFill,
  dialogOpacity,
  dialogScale,
  dialogWidthPct,
  onDialogFillChange,
  onDialogOpacityChange,
  onDialogScaleChange,
  onDialogWidthPctChange,
  onSpriteFramingChange,
  onSpriteOffsetXChange,
  onSpriteOffsetYChange,
  onSpriteScaleChange,
  onWindowScaleChange,
  spriteFramings,
  spriteOffsetX,
  spriteOffsetY,
  sprites,
  spriteScales,
  windowScale,
}: ChatConfigLayoutSpriteSectionsProps) {
  const { t } = useI18n();
  const dialogOpacityPercent = Math.round(dialogOpacity * 100);
  const dialogFillOpacityPercent = Math.round(dialogFill.opacity * 100);
  const dialogScalePercent = Math.round(dialogScale * 100);
  const dialogWidthCustom = dialogWidthPct != null;
  const dialogWidthPctValue = dialogWidthPct ?? runtimeDialogWidthPctDefault;
  const windowScalePercent = Math.round(windowScale * 100);

  const handleDialogOpacityChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDialogOpacityChange(
      clampRuntimeNumber(event.target.value, dialogOpacity, runtimeDialogOpacityMin, runtimeDialogOpacityMax),
    );
  };
  const handleDialogFillOpacityChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDialogFillChange({
      opacity: clampRuntimeNumber(
        event.target.value,
        dialogFill.opacity,
        runtimeDialogFillOpacityMin,
        runtimeDialogFillOpacityMax,
      ),
    });
  };
  const handleDialogFillGradientModeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as ChatStageDialogFillGradientMode;
    if (chatStageDialogFillGradientModes.includes(value)) {
      onDialogFillChange({ gradientMode: value });
    }
  };
  const handleDialogFillGradientDirectionChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as ChatStageDialogFillGradientDirection;
    if (chatStageDialogFillGradientDirections.includes(value)) {
      onDialogFillChange({ gradientDirection: value });
    }
  };
  const handleDialogScaleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDialogScaleChange(
      clampRuntimeNumber(event.target.value, dialogScale, runtimeDialogScaleMin, runtimeDialogScaleMax),
    );
  };
  const handleDialogWidthPctChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDialogWidthPctChange(
      Math.round(
        clampRuntimeNumber(event.target.value, dialogWidthPctValue, runtimeDialogWidthPctMin, runtimeDialogWidthPctMax),
      ),
    );
  };
  const handleSpriteOffsetXChange = (event: ChangeEvent<HTMLInputElement>) => {
    onSpriteOffsetXChange(
      Math.round(clampRuntimeNumber(event.target.value, spriteOffsetX, runtimeSpriteOffsetMin, runtimeSpriteOffsetMax)),
    );
  };
  const handleSpriteOffsetYChange = (event: ChangeEvent<HTMLInputElement>) => {
    onSpriteOffsetYChange(
      Math.round(clampRuntimeNumber(event.target.value, spriteOffsetY, runtimeSpriteOffsetMin, runtimeSpriteOffsetMax)),
    );
  };
  const handleWindowScaleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onWindowScaleChange(
      clampRuntimeNumber(event.target.value, windowScale, runtimeWindowScaleMin, runtimeWindowScaleMax),
    );
  };

  return (
    <>
      <section className="chat-config-dialog__section">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionLayout")}</h3>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.windowScale")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.windowScale")}
              className="chat-config-dialog__range"
              max={runtimeWindowScaleMax}
              min={runtimeWindowScaleMin}
              onChange={handleWindowScaleChange}
              step={runtimeWindowScaleStep}
              type="range"
              value={windowScale}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.scaleValue", { value: windowScalePercent })}
            </span>
          </span>
        </label>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.dialogScale")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.dialogScale")}
              className="chat-config-dialog__range"
              max={runtimeDialogScaleMax}
              min={runtimeDialogScaleMin}
              onChange={handleDialogScaleChange}
              step={runtimeDialogScaleStep}
              type="range"
              value={dialogScale}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.scaleValue", { value: dialogScalePercent })}
            </span>
          </span>
        </label>
        <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
          <label className="chat-config-dialog__label" htmlFor="chat-config-dialog-width-custom">
            {t("chat.config.dialogWidthCustom")}
          </label>
          <Switch
            checked={dialogWidthCustom}
            className="chat-config-dialog__switch"
            id="chat-config-dialog-width-custom"
            onChange={(event) => onDialogWidthPctChange(event.target.checked ? runtimeDialogWidthPctDefault : null)}
          />
        </div>
        {dialogWidthCustom ? (
          <label className="chat-config-dialog__row chat-config-dialog__range-row">
            <span className="chat-config-dialog__label">{t("chat.config.dialogWidth")}</span>
            <span className="chat-config-dialog__range-control">
              <input
                aria-label={t("chat.config.dialogWidth")}
                className="chat-config-dialog__range"
                max={runtimeDialogWidthPctMax}
                min={runtimeDialogWidthPctMin}
                onChange={handleDialogWidthPctChange}
                step={runtimeDialogWidthPctStep}
                type="range"
                value={dialogWidthPctValue}
              />
              <span className="chat-config-dialog__range-value">
                {t("chat.config.dialogWidthValue", { value: dialogWidthPctValue })}
              </span>
            </span>
          </label>
        ) : null}
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.dialogOpacity")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.dialogOpacity")}
              className="chat-config-dialog__range"
              max={runtimeDialogOpacityMax}
              min={runtimeDialogOpacityMin}
              onChange={handleDialogOpacityChange}
              step={runtimeDialogOpacityStep}
              type="range"
              value={dialogOpacity}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.dialogOpacityValue", { value: dialogOpacityPercent })}
            </span>
          </span>
        </label>
        <label className="chat-config-dialog__row">
          <span className="chat-config-dialog__label">{t("chat.config.dialogFillColor")}</span>
          <input
            aria-label={t("chat.config.dialogFillColor")}
            className="chat-config-dialog__color-input"
            onChange={(event) => onDialogFillChange({ color: event.target.value })}
            type="color"
            value={dialogFill.color}
          />
        </label>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.dialogFillOpacity")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.dialogFillOpacity")}
              className="chat-config-dialog__range"
              max={runtimeDialogFillOpacityMax}
              min={runtimeDialogFillOpacityMin}
              onChange={handleDialogFillOpacityChange}
              step={runtimeDialogFillOpacityStep}
              type="range"
              value={dialogFill.opacity}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.dialogOpacityValue", { value: dialogFillOpacityPercent })}
            </span>
          </span>
        </label>
        <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
          <label className="chat-config-dialog__label" htmlFor="chat-config-dialog-fill-gradient">
            {t("chat.config.dialogFillGradient")}
          </label>
          <Switch
            checked={dialogFill.gradient}
            className="chat-config-dialog__switch"
            id="chat-config-dialog-fill-gradient"
            onChange={(event) => onDialogFillChange({ gradient: event.target.checked })}
          />
        </div>
        {dialogFill.gradient ? (
          <label className="chat-config-dialog__row">
            <span className="chat-config-dialog__label">{t("chat.config.dialogFillGradientMode")}</span>
            <Select
              aria-label={t("chat.config.dialogFillGradientMode")}
              className="chat-config-dialog__select"
              onChange={handleDialogFillGradientModeChange}
              value={dialogFill.gradientMode}
            >
              {dialogFillGradientModeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {dialogFill.gradient && dialogFill.gradientMode === "single" ? (
          <label className="chat-config-dialog__row">
            <span className="chat-config-dialog__label">{t("chat.config.dialogFillGradientDirection")}</span>
            <Select
              aria-label={t("chat.config.dialogFillGradientDirection")}
              className="chat-config-dialog__select"
              onChange={handleDialogFillGradientDirectionChange}
              value={dialogFill.gradientDirection}
            >
              {dialogFillGradientDirectionOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {dialogFill.gradient && dialogFill.gradientMode === "dual" ? (
          <label className="chat-config-dialog__row">
            <span className="chat-config-dialog__label">{t("chat.config.dialogFillColor2")}</span>
            <input
              aria-label={t("chat.config.dialogFillColor2")}
              className="chat-config-dialog__color-input"
              onChange={(event) => onDialogFillChange({ color2: event.target.value })}
              type="color"
              value={dialogFill.color2}
            />
          </label>
        ) : null}
      </section>

      <section className="chat-config-dialog__section">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionSprites")}</h3>
        <p className="chat-config-dialog__empty">{t("chat.config.spriteFramingHint")}</p>
        {sprites.length ? (
          <div className="chat-config-dialog__sprite-list">
            {sprites.map((sprite, index) => {
              const spriteKey = runtimeSpriteKey(sprite, index);
              const framingKey = runtimeSpriteFramingKey(sprite, index);
              const spriteLabel = runtimeSpriteLabel(sprite, index);
              const value = spriteScales[spriteKey] ?? spriteScales[runtimeSpriteDefaultScaleKey] ?? 1;
              return (
                <div key={framingKey}>
                  <label className="chat-config-dialog__row chat-config-dialog__range-row">
                    <span className="chat-config-dialog__label">{spriteLabel}</span>
                    <span className="chat-config-dialog__range-control">
                      <input
                        aria-label={`${t("chat.config.spriteScale")}: ${spriteLabel}`}
                        className="chat-config-dialog__range"
                        max={runtimeSpriteScaleMax}
                        min={runtimeSpriteScaleMin}
                        onChange={(event) =>
                          onSpriteScaleChange(
                            spriteKey,
                            clampRuntimeNumber(event.target.value, value, runtimeSpriteScaleMin, runtimeSpriteScaleMax),
                          )
                        }
                        step={runtimeSpriteScaleStep}
                        type="range"
                        value={value}
                      />
                      <span className="chat-config-dialog__range-value">
                        {t("chat.config.scaleValue", { value: Math.round(value * 100) })}
                      </span>
                    </span>
                  </label>
                  <SpriteFramingControl
                    label={spriteLabel}
                    value={spriteFramings[framingKey]}
                    onChange={(framing) => onSpriteFramingChange(framingKey, framing)}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="chat-config-dialog__empty">{t("chat.config.spriteEmpty")}</p>
        )}
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.spriteOffsetX")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.spriteOffsetX")}
              className="chat-config-dialog__range"
              max={runtimeSpriteOffsetMax}
              min={runtimeSpriteOffsetMin}
              onChange={handleSpriteOffsetXChange}
              step={runtimeSpriteOffsetStep}
              type="range"
              value={spriteOffsetX}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.spriteOffsetValue", { value: spriteOffsetX })}
            </span>
          </span>
        </label>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.spriteOffsetY")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.spriteOffsetY")}
              className="chat-config-dialog__range"
              max={runtimeSpriteOffsetMax}
              min={runtimeSpriteOffsetMin}
              onChange={handleSpriteOffsetYChange}
              step={runtimeSpriteOffsetStep}
              type="range"
              value={spriteOffsetY}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.spriteOffsetValue", { value: spriteOffsetY })}
            </span>
          </span>
        </label>
      </section>
    </>
  );
}
