import { useEffect, useState } from "react";
import { Play, X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type {
  ChatTurnOptions,
  ChatTurnState,
  MemoryMode,
  PluginActionRunContext,
} from "../../../shared/platform/types";
import { PluginInlineSections } from "../../../shared/plugin/PluginPageSections";
import { Button, IconButton, SegmentedRadio, Switch } from "../../../shared/ui";

const MEMORY_MODE_ITEMS: ReadonlyArray<{
  value: MemoryMode;
  labelKey: "chat.memoryMode.isolated" | "chat.memoryMode.shared" | "chat.memoryMode.inheritReadonly";
}> = [
  { value: "isolated", labelKey: "chat.memoryMode.isolated" },
  { value: "shared", labelKey: "chat.memoryMode.shared" },
  { value: "inherit_readonly", labelKey: "chat.memoryMode.inheritReadonly" },
];

export function ChatTurnSettingsPopover({
  behaviorId,
  bgmVolume,
  effectVolume,
  keyboardShortcuts = true,
  longPressTalk,
  memoryMode,
  onBgmVolumeChange,
  onEffectVolumeChange,
  onLongPressTalkChange,
  onMemoryModeChange,
  onCancelBatch,
  onClose,
  onEditConversation,
  onFlushBatch,
  onTurnOptionsChange,
  open,
  pluginContext,
  sessionId,
  turnOptions,
  turnState,
}: {
  behaviorId?: string;
  bgmVolume: number;
  effectVolume: number;
  /** False where there is no physical keyboard (a phone): settings that are only about keys are left out. */
  keyboardShortcuts?: boolean;
  longPressTalk: boolean;
  memoryMode?: MemoryMode;
  onBgmVolumeChange: (value: number) => void;
  onEffectVolumeChange: (value: number) => void;
  onLongPressTalkChange: (value: boolean) => void;
  onMemoryModeChange?: (mode: MemoryMode) => void;
  onCancelBatch: () => void;
  onClose: () => void;
  onEditConversation?: () => void;
  onFlushBatch: () => void;
  onTurnOptionsChange: (options: ChatTurnOptions) => void;
  open: boolean;
  pluginContext?: PluginActionRunContext;
  sessionId?: string;
  turnOptions: ChatTurnOptions;
  turnState: ChatTurnState;
}) {
  const { t } = useI18n();
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(turnState.remainingSeconds);

  useEffect(() => {
    setRemainingSeconds(turnState.remainingSeconds);
  }, [turnState.remainingSeconds]);

  useEffect(() => {
    if (!open || !turnState.scheduled || remainingSeconds == null || remainingSeconds <= 0) {
      return;
    }
    const timer = window.setTimeout(
      () => setRemainingSeconds((current) => (current == null ? null : Math.max(0, current - 1))),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [open, remainingSeconds, turnState.scheduled]);

  if (!open) {
    return null;
  }

  return (
    <section
      aria-label={t("chat.input.settings")}
      className="dialog-stage-controls__chat-settings"
      id="chat-turn-settings-popover"
      role="dialog"
    >
      <header className="dialog-stage-controls__chat-settings-header">
        <strong>{t("chat.input.settings")}</strong>
        <IconButton className="dialog-stage-controls__chat-settings-close" label={t("common.close")} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </header>
      {onEditConversation && <Button onClick={onEditConversation}>{t("conversation.editCurrent")}</Button>}
      <div className="dialog-stage-controls__chat-settings-options">
        <Switch
          checked={turnOptions.batchEnabled}
          className="dialog-stage-controls__chat-setting"
          id="chat-turn-settings-batch"
          onChange={(event) => onTurnOptionsChange({ ...turnOptions, batchEnabled: event.currentTarget.checked })}
        >
          {t("chat.config.batchEnabled")}
        </Switch>
        <Switch
          checked={turnOptions.interruptEnabled}
          className="dialog-stage-controls__chat-setting"
          id="chat-turn-settings-interrupt"
          onChange={(event) => onTurnOptionsChange({ ...turnOptions, interruptEnabled: event.currentTarget.checked })}
        >
          {t("chat.config.interruptEnabled")}
        </Switch>
        {keyboardShortcuts ? (
          <Switch
            checked={longPressTalk}
            className="dialog-stage-controls__chat-setting"
            id="chat-turn-settings-hold-to-talk"
            onChange={(event) => onLongPressTalkChange(event.currentTarget.checked)}
          >
            {t("chat.config.longPressTalk")}
          </Switch>
        ) : null}
        <label className="dialog-stage-controls__chat-setting dialog-stage-controls__chat-slider">
          <span className="dialog-stage-controls__chat-slider-label">
            {t("chat.config.bgmVolume")}
            <span className="dialog-stage-controls__chat-slider-value">{Math.round(bgmVolume * 100)}%</span>
          </span>
          <input
            aria-label={t("chat.config.bgmVolume")}
            className="dialog-stage-controls__chat-slider-input"
            max={1}
            min={0}
            onChange={(event) => onBgmVolumeChange(Number(event.currentTarget.value))}
            step={0.05}
            type="range"
            value={bgmVolume}
          />
        </label>
        <label className="dialog-stage-controls__chat-setting dialog-stage-controls__chat-slider">
          <span className="dialog-stage-controls__chat-slider-label">
            {t("chat.config.effectVolume")}
            <span className="dialog-stage-controls__chat-slider-value">{Math.round(effectVolume * 100)}%</span>
          </span>
          <input
            aria-label={t("chat.config.effectVolume")}
            className="dialog-stage-controls__chat-slider-input"
            max={1}
            min={0}
            onChange={(event) => onEffectVolumeChange(Number(event.currentTarget.value))}
            step={0.05}
            type="range"
            value={effectVolume}
          />
        </label>
        {memoryMode && onMemoryModeChange ? (
          <div className="dialog-stage-controls__chat-setting dialog-stage-controls__chat-slider">
            <span className="dialog-stage-controls__chat-slider-label">{t("chat.memoryMode.label")}</span>
            <SegmentedRadio
              ariaLabel={t("chat.memoryMode.label")}
              onChange={onMemoryModeChange}
              options={MEMORY_MODE_ITEMS.map((item) => ({
                label: t(item.labelKey),
                value: item.value,
              }))}
              size="sm"
              value={memoryMode}
            />
          </div>
        ) : null}
      </div>
      {turnOptions.batchEnabled && turnState.pendingCount > 0 ? (
        <div className="dialog-stage-controls__batch-row">
          <span className="dialog-stage-controls__batch-status" role="status">
            {turnState.typing
              ? t("chat.input.batchWaiting", { count: turnState.pendingCount })
              : t("chat.input.batchCountdown", {
                  count: turnState.pendingCount,
                  seconds: remainingSeconds ?? turnOptions.batchIdleSeconds,
                })}
          </span>
          <div className="dialog-stage-controls__batch-actions">
            <IconButton label={t("chat.input.batchSendNow")} onClick={onFlushBatch}>
              <Play aria-hidden />
            </IconButton>
            <IconButton label={t("chat.input.batchCancel")} onClick={onCancelBatch}>
              <X aria-hidden />
            </IconButton>
          </div>
        </div>
      ) : null}
      <PluginInlineSections
        compact
        context={{
          ...pluginContext,
          entityId: pluginContext?.entityId ?? (sessionId || undefined),
          entityType: pluginContext?.entityType ?? "chat-session",
          extra: {
            behaviorId: behaviorId ?? "",
            sessionId: sessionId ?? "",
            ...pluginContext?.extra,
          },
          page: "chat-turn-settings",
        }}
        enabled={open}
        entityId={sessionId || undefined}
        entityType="chat-session"
        extra={{
          behaviorId: behaviorId ?? "",
          sessionId: sessionId ?? "",
          ...pluginContext?.extra,
        }}
        page="chat-turn-settings"
      />
    </section>
  );
}
