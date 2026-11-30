import type { ChangeEvent } from "react";

import { useI18n } from "../../../../shared/i18n";
import { Select, Switch } from "../../../../shared/ui";
import {
  chatStageTextAlignments,
  chatStageTextDirections,
  clampRuntimeNumber,
  runtimeDialogFontSizeMax,
  runtimeDialogFontSizeMin,
  runtimeNameFontSizeMax,
  runtimeNameFontSizeMin,
  type ChatStageTextAlign,
  type ChatStageTextDirection,
  type ChatStageTextStyleConfig,
  type ChatStageTextStylePatch,
  type ChatStageTextStyleTarget,
} from "../../runtimeConfig";

const dialogTextDirectionOptions: Array<{
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  value: ChatStageTextDirection;
}> = [
  { labelKey: "chat.config.textDirectionLtr", value: "ltr" },
  { labelKey: "chat.config.textDirectionRtl", value: "rtl" },
];

const dialogTextAlignOptions: Array<{
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  value: ChatStageTextAlign;
}> = [
  { labelKey: "chat.config.dialogTextAlignCenter", value: "center" },
  { labelKey: "chat.config.dialogTextAlignLeft", value: "left" },
  { labelKey: "chat.config.dialogTextAlignRight", value: "right" },
  { labelKey: "chat.config.dialogTextAlignJustify", value: "justify" },
];

export interface ChatConfigTypographySectionProps {
  dialogText: ChatStageTextStyleConfig;
  effectiveDialogText?: ChatStageTextStyleConfig;
  effectiveNameText?: ChatStageTextStyleConfig;
  nameText: ChatStageTextStyleConfig;
  onTextStyleChange: (target: ChatStageTextStyleTarget, patch: ChatStageTextStylePatch) => void;
}

export function ChatConfigTypographySection({
  dialogText,
  effectiveDialogText,
  effectiveNameText,
  nameText,
  onTextStyleChange,
}: ChatConfigTypographySectionProps) {
  const { t } = useI18n();
  const dialogTextView = effectiveDialogText ?? dialogText;
  const nameTextView = effectiveNameText ?? nameText;
  const dialogBoldChecked = dialogText.boldOverride === true ? dialogText.bold : dialogTextView.bold;
  const nameBoldChecked = nameText.boldOverride === true ? nameText.bold : nameTextView.bold;

  const handleTextStyleSizeChange =
    (target: ChatStageTextStyleTarget, current: number, min: number, max: number) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      onTextStyleChange(target, { fontSize: Math.round(clampRuntimeNumber(event.target.value, current, min, max)) });
    };
  const handleDialogTextDirectionChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as ChatStageTextDirection;
    if (chatStageTextDirections.includes(value)) {
      onTextStyleChange("dialogText", { direction: value });
    }
  };
  const handleDialogTextAlignChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as ChatStageTextAlign;
    if (chatStageTextAlignments.includes(value)) {
      onTextStyleChange("dialogText", { align: value, alignOverride: true });
    }
  };

  return (
    <section className="chat-config-dialog__section">
      <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionTypography")}</h3>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.nameFontFamily")}</span>
        <input
          className="chat-config-dialog__text-input"
          onChange={(event) => onTextStyleChange("nameText", { fontFamily: event.target.value })}
          placeholder={nameTextView.fontFamily || t("chat.config.fontFamilyPlaceholder")}
          value={nameText.fontFamily}
        />
      </label>
      <label className="chat-config-dialog__row chat-config-dialog__range-row">
        <span className="chat-config-dialog__label">{t("chat.config.nameFontSize")}</span>
        <span className="chat-config-dialog__range-control">
          <input
            aria-label={t("chat.config.nameFontSize")}
            className="chat-config-dialog__range"
            max={runtimeNameFontSizeMax}
            min={runtimeNameFontSizeMin}
            onChange={handleTextStyleSizeChange(
              "nameText",
              nameTextView.fontSize,
              runtimeNameFontSizeMin,
              runtimeNameFontSizeMax,
            )}
            step={1}
            type="range"
            value={nameTextView.fontSize}
          />
          <span className="chat-config-dialog__range-value">
            {t("chat.config.fontSizeValue", { value: nameTextView.fontSize })}
          </span>
        </span>
      </label>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.nameColor")}</span>
        <input
          aria-label={t("chat.config.nameColor")}
          className="chat-config-dialog__color-input"
          onChange={(event) => onTextStyleChange("nameText", { color: event.target.value })}
          type="color"
          value={nameTextView.color}
        />
      </label>
      <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
        <label className="chat-config-dialog__label" htmlFor="chat-config-name-bold">
          {t("chat.config.nameBold")}
        </label>
        <Switch
          checked={nameBoldChecked}
          className="chat-config-dialog__switch"
          id="chat-config-name-bold"
          onChange={(event) => onTextStyleChange("nameText", { bold: event.target.checked, boldOverride: true })}
        />
      </div>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.dialogFontFamily")}</span>
        <input
          className="chat-config-dialog__text-input"
          onChange={(event) => onTextStyleChange("dialogText", { fontFamily: event.target.value })}
          placeholder={dialogTextView.fontFamily || t("chat.config.fontFamilyPlaceholder")}
          value={dialogText.fontFamily}
        />
      </label>
      <label className="chat-config-dialog__row chat-config-dialog__range-row">
        <span className="chat-config-dialog__label">{t("chat.config.dialogFontSize")}</span>
        <span className="chat-config-dialog__range-control">
          <input
            aria-label={t("chat.config.dialogFontSize")}
            className="chat-config-dialog__range"
            max={runtimeDialogFontSizeMax}
            min={runtimeDialogFontSizeMin}
            onChange={handleTextStyleSizeChange(
              "dialogText",
              dialogTextView.fontSize,
              runtimeDialogFontSizeMin,
              runtimeDialogFontSizeMax,
            )}
            step={1}
            type="range"
            value={dialogTextView.fontSize}
          />
          <span className="chat-config-dialog__range-value">
            {t("chat.config.fontSizeValue", { value: dialogTextView.fontSize })}
          </span>
        </span>
      </label>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.dialogTextDirection")}</span>
        <Select
          aria-label={t("chat.config.dialogTextDirection")}
          className="chat-config-dialog__select"
          onChange={handleDialogTextDirectionChange}
          value={dialogTextView.direction ?? "ltr"}
        >
          {dialogTextDirectionOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </Select>
      </label>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.dialogTextAlign")}</span>
        <Select
          aria-label={t("chat.config.dialogTextAlign")}
          className="chat-config-dialog__select"
          onChange={handleDialogTextAlignChange}
          value={dialogTextView.align ?? "center"}
        >
          {dialogTextAlignOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </Select>
      </label>
      <label className="chat-config-dialog__row">
        <span className="chat-config-dialog__label">{t("chat.config.dialogColor")}</span>
        <input
          aria-label={t("chat.config.dialogColor")}
          className="chat-config-dialog__color-input"
          onChange={(event) => onTextStyleChange("dialogText", { color: event.target.value })}
          type="color"
          value={dialogTextView.color}
        />
      </label>
      <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
        <label className="chat-config-dialog__label" htmlFor="chat-config-dialog-bold">
          {t("chat.config.dialogBold")}
        </label>
        <Switch
          checked={dialogBoldChecked}
          className="chat-config-dialog__switch"
          id="chat-config-dialog-bold"
          onChange={(event) => onTextStyleChange("dialogText", { bold: event.target.checked, boldOverride: true })}
        />
      </div>
    </section>
  );
}
