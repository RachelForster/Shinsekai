import { useId, type ChangeEvent, type KeyboardEvent } from "react";
import { Keyboard, Languages, RotateCcw } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import type { ChatCommand, ChatTurnOptions } from "../../../../shared/platform/types";
import { Button, Select, Switch } from "../../../../shared/ui";
import {
  DEFAULT_MINI_INPUT_SHORTCUT,
  formatMiniInputShortcut,
  normalizeMiniInputShortcut,
  shortcutFromKeyboardEvent,
} from "../../miniInputShortcut";
import { clampRuntimeNumber, runtimeTextSpeedMax, runtimeTextSpeedMin } from "../../runtimeConfig";

const chatVoiceLanguages = [
  { labelKey: "system.asr.langAuto", value: "auto" },
  { labelKey: "system.asr.langJa", value: "ja" },
  { labelKey: "system.asr.langEn", value: "en" },
  { labelKey: "system.asr.langZh", value: "zh" },
  { labelKey: "system.asr.langYue", value: "yue" },
] as const;

export interface ChatConfigAppearanceSectionsProps {
  alwaysOnTop: boolean;
  autoHideInput: boolean;
  autoHideTopTools: boolean;
  configThemeColor: string;
  configUseMainThemeColor: boolean;
  immersiveAvailable?: boolean;
  immersiveMode: boolean;
  mainThemeColor: string;
  miniInputShortcut: string;
  onAlwaysOnTopChange: (value: boolean) => void;
  onAutoHideInputChange: (value: boolean) => void;
  onAutoHideTopToolsChange: (value: boolean) => void;
  onCommand: (command: ChatCommand) => void;
  onConfigThemeColorChange: (value: string) => void;
  onConfigUseMainThemeColorChange: (value: boolean) => void;
  onImmersiveModeChange: (value: boolean) => void;
  onMiniInputShortcutChange?: (value: string) => void;
  onRecordingShortcutChange: (recording: boolean | ((current: boolean) => boolean)) => void;
  onResetThemeAppearance: () => void;
  onTextSpeedChange: (value: number) => void;
  onTurnOptionsChange: (options: ChatTurnOptions) => void;
  recordingShortcut: boolean;
  textSpeed: number;
  turnOptions: ChatTurnOptions;
  voiceLanguage: string;
  windowControlsAvailable: boolean;
}

export function ChatConfigAppearanceSections({
  alwaysOnTop,
  autoHideInput,
  autoHideTopTools,
  configThemeColor,
  configUseMainThemeColor,
  immersiveAvailable = true,
  immersiveMode,
  mainThemeColor,
  miniInputShortcut,
  onAlwaysOnTopChange,
  onAutoHideInputChange,
  onAutoHideTopToolsChange,
  onCommand,
  onConfigThemeColorChange,
  onConfigUseMainThemeColorChange,
  onImmersiveModeChange,
  onMiniInputShortcutChange,
  onRecordingShortcutChange,
  onResetThemeAppearance,
  onTextSpeedChange,
  onTurnOptionsChange,
  recordingShortcut,
  textSpeed,
  turnOptions,
  voiceLanguage,
  windowControlsAvailable,
}: ChatConfigAppearanceSectionsProps) {
  const { t } = useI18n();
  const miniShortcutLabelId = useId();
  const configThemeColorView = configUseMainThemeColor ? mainThemeColor : configThemeColor;
  const normalizedMiniShortcut = normalizeMiniInputShortcut(miniInputShortcut, "");
  const formattedMiniShortcut = formatMiniInputShortcut(normalizedMiniShortcut);

  const handleMiniShortcutKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recordingShortcut) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      onRecordingShortcutChange(false);
      return;
    }
    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      onMiniInputShortcutChange?.("");
      onRecordingShortcutChange(false);
      return;
    }
    const recorded = shortcutFromKeyboardEvent(event.nativeEvent);
    if (recorded) {
      onMiniInputShortcutChange?.(recorded);
      onRecordingShortcutChange(false);
    }
  };

  const handleTextSpeedChange = (event: ChangeEvent<HTMLInputElement>) => {
    onTextSpeedChange(
      Math.round(clampRuntimeNumber(event.target.value, textSpeed, runtimeTextSpeedMin, runtimeTextSpeedMax)),
    );
  };

  return (
    <>
      {windowControlsAvailable ? (
        <section className="chat-config-dialog__section">
          <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionWindow")}</h3>
          <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
            <label className="chat-config-dialog__label" htmlFor="chat-config-always-on-top">
              {t("chat.config.alwaysOnTop")}
            </label>
            <Switch
              checked={alwaysOnTop}
              className="chat-config-dialog__switch"
              id="chat-config-always-on-top"
              onChange={(event) => onAlwaysOnTopChange(event.target.checked)}
            />
          </div>
        </section>
      ) : null}
      <section className="chat-config-dialog__section">
        <div className="chat-config-dialog__section-heading">
          <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionMenuAppearance")}</h3>
          <Button
            className="chat-config-dialog__theme-reset"
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={onResetThemeAppearance}
            variant="ghost"
          >
            {t("chat.config.resetThemeAppearance")}
          </Button>
        </div>
        <p className="chat-config-dialog__help">{t("chat.config.resetThemeAppearanceHelp")}</p>
        <label className="chat-config-dialog__row">
          <span className="chat-config-dialog__label">{t("chat.config.menuThemeColor")}</span>
          <input
            aria-label={t("chat.config.menuThemeColor")}
            className="chat-config-dialog__color-input"
            disabled={configUseMainThemeColor}
            onChange={(event) => onConfigThemeColorChange(event.target.value)}
            type="color"
            value={configThemeColorView}
          />
        </label>
        <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
          <label className="chat-config-dialog__label" htmlFor="chat-config-use-main-theme-color">
            {t("chat.config.useMainThemeColor")}
          </label>
          <Switch
            checked={configUseMainThemeColor}
            className="chat-config-dialog__switch"
            id="chat-config-use-main-theme-color"
            onChange={(event) => onConfigUseMainThemeColorChange(event.target.checked)}
          />
        </div>
      </section>
      {immersiveAvailable ? (
        <section className="chat-config-dialog__section">
          <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionImmersive")}</h3>
          <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
            <label className="chat-config-dialog__label" htmlFor="chat-config-immersive-mode">
              {t("chat.config.immersiveMode")}
            </label>
            <Switch
              checked={immersiveMode}
              className="chat-config-dialog__switch"
              id="chat-config-immersive-mode"
              onChange={(event) => onImmersiveModeChange(event.target.checked)}
            />
          </div>
          <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
            <label className="chat-config-dialog__label" htmlFor="chat-config-auto-hide-top-tools">
              {t("chat.config.autoHideTopTools")}
            </label>
            <Switch
              checked={autoHideTopTools}
              className="chat-config-dialog__switch"
              disabled={!immersiveMode}
              id="chat-config-auto-hide-top-tools"
              onChange={(event) => onAutoHideTopToolsChange(event.target.checked)}
            />
          </div>
          <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
            <label className="chat-config-dialog__label" htmlFor="chat-config-auto-hide-input">
              {t("chat.config.autoHideInput")}
            </label>
            <Switch
              checked={autoHideInput}
              className="chat-config-dialog__switch"
              disabled={!immersiveMode}
              id="chat-config-auto-hide-input"
              onChange={(event) => onAutoHideInputChange(event.target.checked)}
            />
          </div>
        </section>
      ) : null}
      <section className="chat-config-dialog__section">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionMiniAvatar")}</h3>
        <div className="chat-config-dialog__row">
          <span className="chat-config-dialog__label" id={miniShortcutLabelId}>
            <Keyboard aria-hidden className="chat-config-dialog__voice-icon" />
            {t("chat.config.miniInputShortcut")}
          </span>
          <div className="chat-config-dialog__shortcut-control">
            <button
              aria-labelledby={miniShortcutLabelId}
              aria-pressed={recordingShortcut}
              className="chat-config-dialog__shortcut-recorder"
              data-recording={recordingShortcut ? "true" : "false"}
              onBlur={() => onRecordingShortcutChange(false)}
              onClick={() => onRecordingShortcutChange((current) => !current)}
              onKeyDown={handleMiniShortcutKeyDown}
              type="button"
            >
              {recordingShortcut
                ? t("chat.config.miniInputShortcutRecording")
                : formattedMiniShortcut || t("chat.config.miniInputShortcutUnset")}
            </button>
            {normalizedMiniShortcut ? (
              <Button
                aria-label={`${t("chat.config.miniInputShortcut")}: ${t("chat.config.miniInputShortcutClear")}`}
                className="chat-config-dialog__shortcut-action"
                onClick={() => {
                  onRecordingShortcutChange(false);
                  onMiniInputShortcutChange?.("");
                }}
                variant="ghost"
              >
                {t("chat.config.miniInputShortcutClear")}
              </Button>
            ) : null}
            {normalizedMiniShortcut !== DEFAULT_MINI_INPUT_SHORTCUT ? (
              <Button
                aria-label={`${t("chat.config.miniInputShortcut")}: ${t("chat.config.miniInputShortcutReset")}`}
                className="chat-config-dialog__shortcut-action"
                onClick={() => {
                  onRecordingShortcutChange(false);
                  onMiniInputShortcutChange?.(DEFAULT_MINI_INPUT_SHORTCUT);
                }}
                variant="ghost"
              >
                {t("chat.config.miniInputShortcutReset")}
              </Button>
            ) : null}
          </div>
        </div>
        <p className="chat-config-dialog__help">{t("chat.config.miniInputShortcutHelp")}</p>
      </section>
      <section className="chat-config-dialog__section">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionSending")}</h3>
        <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
          <label className="chat-config-dialog__label" htmlFor="chat-config-interrupt-enabled">
            {t("chat.config.interruptEnabled")}
          </label>
          <Switch
            checked={turnOptions.interruptEnabled}
            className="chat-config-dialog__switch"
            id="chat-config-interrupt-enabled"
            onChange={(event) => onTurnOptionsChange({ ...turnOptions, interruptEnabled: event.target.checked })}
          />
        </div>
        <p className="chat-config-dialog__help">{t("chat.config.interruptHelp")}</p>
        <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
          <label className="chat-config-dialog__label" htmlFor="chat-config-batch-enabled">
            {t("chat.config.batchEnabled")}
          </label>
          <Switch
            checked={turnOptions.batchEnabled}
            className="chat-config-dialog__switch"
            id="chat-config-batch-enabled"
            onChange={(event) => onTurnOptionsChange({ ...turnOptions, batchEnabled: event.target.checked })}
          />
        </div>
        <p className="chat-config-dialog__help">{t("chat.config.batchHelp")}</p>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.batchTimeout")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.batchTimeout")}
              className="chat-config-dialog__range"
              disabled={!turnOptions.batchEnabled}
              max={120}
              min={0.3}
              onChange={(event) =>
                onTurnOptionsChange({ ...turnOptions, batchIdleSeconds: Number(event.target.value) })
              }
              step={0.1}
              type="range"
              value={turnOptions.batchIdleSeconds}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.batchTimeoutValue", { value: turnOptions.batchIdleSeconds })}
            </span>
          </span>
        </label>
      </section>
      <section className="chat-config-dialog__section">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionConversation")}</h3>
        <label className="chat-config-dialog__row chat-config-dialog__voice">
          <span className="chat-config-dialog__label">
            <Languages aria-hidden className="chat-config-dialog__voice-icon" />
            {t("template.field.voiceLanguage")}
          </span>
          <Select
            aria-label={t("template.field.voiceLanguage")}
            className="chat-config-dialog__voice-select"
            onChange={(event) => onCommand({ payload: event.target.value, type: "change-voice-language" })}
            value={voiceLanguage}
          >
            {chatVoiceLanguages.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </Select>
        </label>
        <label className="chat-config-dialog__row chat-config-dialog__range-row">
          <span className="chat-config-dialog__label">{t("chat.config.textSpeed")}</span>
          <span className="chat-config-dialog__range-control">
            <input
              aria-label={t("chat.config.textSpeed")}
              className="chat-config-dialog__range"
              max={runtimeTextSpeedMax}
              min={runtimeTextSpeedMin}
              onChange={handleTextSpeedChange}
              step={1}
              type="range"
              value={textSpeed}
            />
            <span className="chat-config-dialog__range-value">
              {t("chat.config.textSpeedValue", { value: textSpeed })}
            </span>
          </span>
        </label>
      </section>
    </>
  );
}
