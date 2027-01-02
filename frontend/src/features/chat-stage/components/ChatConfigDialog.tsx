import { useEffect, useId, useState } from "react";

import type { VisualFraming } from "../../../modules/character-visual";
import { useI18n } from "../../../shared/i18n";
import type { ChatCommand, ChatTurnOptions, PluginActionRunContext } from "../../../shared/platform/types";
import { PluginInlineSections } from "../../../shared/plugin/PluginPageSections";
import { PluginSlot, type PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import type { ChatStageSprite } from "../chatState";
import { DEFAULT_MINI_INPUT_SHORTCUT } from "../miniInputShortcut";
import type {
  ChatStageDialogFillConfig,
  ChatStageDialogFillPatch,
  ChatStageTextStyleConfig,
  ChatStageTextStylePatch,
  ChatStageTextStyleTarget,
} from "../runtimeConfig";
import { ChatStageModal } from "./ChatStageModal";
import { ChatConfigAppearanceSections } from "./chat-config/ChatConfigAppearanceSections";
import { ChatConfigFloatingSection } from "./chat-config/ChatConfigFloatingSection";
import { ChatConfigLayoutSpriteSections } from "./chat-config/ChatConfigLayoutSpriteSections";
import { ChatConfigResetSection } from "./chat-config/ChatConfigResetSection";
import { ChatConfigTypographySection } from "./chat-config/ChatConfigTypographySection";

export function ChatConfigDialog({
  alwaysOnTop,
  autoHideInput,
  autoHideTopTools,
  behaviorId,
  configThemeColor,
  configUseMainThemeColor,
  dialogOpacity,
  dialogFill,
  dialogScale,
  dialogWidthPct,
  dialogText,
  effectiveDialogText,
  effectiveNameText,
  immersiveMode,
  mainThemeColor,
  miniInputShortcut = DEFAULT_MINI_INPUT_SHORTCUT,
  nameText,
  onAlwaysOnTopChange,
  onAutoHideInputChange,
  onAutoHideTopToolsChange,
  onConfigThemeColorChange,
  onConfigUseMainThemeColorChange,
  onClose,
  onCommand,
  onDialogOpacityChange,
  onDialogFillChange,
  onDialogScaleChange,
  onDialogWidthPctChange,
  onImmersiveModeChange,
  onMiniInputShortcutChange,
  onResetAll,
  onResetThemeAppearance,
  onOpenPluginPage,
  onSpriteOffsetXChange,
  onSpriteOffsetYChange,
  onSpriteScaleChange,
  onSpriteFramingChange,
  onTextSpeedChange,
  onTextStyleChange,
  onTurnOptionsChange,
  onWindowScaleChange,
  open,
  phoneLayout = false,
  pluginContext,
  sessionId,
  spriteOffsetX,
  spriteOffsetY,
  spriteScales,
  spriteFramings,
  sprites,
  textSpeed,
  turnOptions,
  voiceLanguage,
  windowControlsAvailable,
  windowScale,
}: {
  alwaysOnTop: boolean;
  autoHideInput: boolean;
  autoHideTopTools: boolean;
  behaviorId?: string;
  configThemeColor: string;
  configUseMainThemeColor: boolean;
  dialogOpacity: number;
  dialogFill: ChatStageDialogFillConfig;
  dialogScale: number;
  dialogWidthPct: number | null;
  dialogText: ChatStageTextStyleConfig;
  effectiveDialogText?: ChatStageTextStyleConfig;
  effectiveNameText?: ChatStageTextStyleConfig;
  immersiveMode: boolean;
  mainThemeColor: string;
  miniInputShortcut?: string;
  nameText: ChatStageTextStyleConfig;
  onAlwaysOnTopChange: (value: boolean) => void;
  onAutoHideInputChange: (value: boolean) => void;
  onAutoHideTopToolsChange: (value: boolean) => void;
  onConfigThemeColorChange: (value: string) => void;
  onConfigUseMainThemeColorChange: (value: boolean) => void;
  onClose: () => void;
  onCommand: (command: ChatCommand) => void;
  onDialogOpacityChange: (value: number) => void;
  onDialogFillChange: (patch: ChatStageDialogFillPatch) => void;
  onDialogScaleChange: (value: number) => void;
  onDialogWidthPctChange: (value: number | null) => void;
  onImmersiveModeChange: (value: boolean) => void;
  onMiniInputShortcutChange?: (value: string) => void;
  onResetAll: () => () => void;
  onResetThemeAppearance: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  onSpriteOffsetXChange: (value: number) => void;
  onSpriteOffsetYChange: (value: number) => void;
  onSpriteScaleChange: (spriteKey: string, value: number) => void;
  onSpriteFramingChange: (spriteKey: string, value: VisualFraming) => void;
  onTextSpeedChange: (value: number) => void;
  onTextStyleChange: (target: ChatStageTextStyleTarget, patch: ChatStageTextStylePatch) => void;
  onTurnOptionsChange: (options: ChatTurnOptions) => void;
  onWindowScaleChange: (value: number) => void;
  open: boolean;
  /** The phone stage always shows its bars, so it has no switches for hiding them. */
  phoneLayout?: boolean;
  pluginContext?: PluginActionRunContext;
  sessionId?: string;
  spriteOffsetX: number;
  spriteOffsetY: number;
  spriteScales: Record<string, number>;
  spriteFramings: Record<string, VisualFraming>;
  sprites: ChatStageSprite[];
  textSpeed: number;
  turnOptions: ChatTurnOptions;
  voiceLanguage: string;
  windowControlsAvailable: boolean;
  windowScale: number;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [recordingShortcut, setRecordingShortcut] = useState(false);

  useEffect(() => {
    if (!open) {
      setRecordingShortcut(false);
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const resolvedContext: PluginActionRunContext = {
    ...pluginContext,
    entityId: pluginContext?.entityId ?? (sessionId || undefined),
    entityType: pluginContext?.entityType ?? "chat-session",
    extra: {
      behaviorId: behaviorId ?? "",
      sessionId: sessionId ?? "",
      ...pluginContext?.extra,
    },
    page: "chat-config",
  };

  return (
    <ChatStageModal
      backdropClassName="chat-config-backdrop"
      closeLabel={t("common.close")}
      dialogClassName="chat-config-dialog"
      floating
      dialogId="chat-stage-dialog-config"
      labelledBy={titleId}
      onClose={onClose}
      open={open}
      title={t("chat.toolbar.config")}
    >
      <div className="chat-stage-modal__body chat-config-dialog__body">
        <ChatConfigResetSection onResetAll={onResetAll} />
        <ChatConfigAppearanceSections
          alwaysOnTop={alwaysOnTop}
          autoHideInput={autoHideInput}
          autoHideTopTools={autoHideTopTools}
          configThemeColor={configThemeColor}
          configUseMainThemeColor={configUseMainThemeColor}
          immersiveAvailable={!phoneLayout}
          immersiveMode={immersiveMode}
          mainThemeColor={mainThemeColor}
          miniInputShortcut={miniInputShortcut}
          onAlwaysOnTopChange={onAlwaysOnTopChange}
          onAutoHideInputChange={onAutoHideInputChange}
          onAutoHideTopToolsChange={onAutoHideTopToolsChange}
          onCommand={onCommand}
          onConfigThemeColorChange={onConfigThemeColorChange}
          onConfigUseMainThemeColorChange={onConfigUseMainThemeColorChange}
          onImmersiveModeChange={onImmersiveModeChange}
          onMiniInputShortcutChange={onMiniInputShortcutChange}
          onRecordingShortcutChange={setRecordingShortcut}
          onResetThemeAppearance={onResetThemeAppearance}
          onTextSpeedChange={onTextSpeedChange}
          onTurnOptionsChange={onTurnOptionsChange}
          recordingShortcut={recordingShortcut}
          textSpeed={textSpeed}
          turnOptions={turnOptions}
          voiceLanguage={voiceLanguage}
          windowControlsAvailable={windowControlsAvailable}
        />
        <ChatConfigFloatingSection />
        <ChatConfigTypographySection
          dialogText={dialogText}
          effectiveDialogText={effectiveDialogText}
          effectiveNameText={effectiveNameText}
          nameText={nameText}
          onTextStyleChange={onTextStyleChange}
        />
        <ChatConfigLayoutSpriteSections
          dialogFill={dialogFill}
          dialogOpacity={dialogOpacity}
          dialogScale={dialogScale}
          dialogWidthPct={dialogWidthPct}
          onDialogFillChange={onDialogFillChange}
          onDialogOpacityChange={onDialogOpacityChange}
          onDialogScaleChange={onDialogScaleChange}
          onDialogWidthPctChange={onDialogWidthPctChange}
          onSpriteFramingChange={onSpriteFramingChange}
          onSpriteOffsetXChange={onSpriteOffsetXChange}
          onSpriteOffsetYChange={onSpriteOffsetYChange}
          onSpriteScaleChange={onSpriteScaleChange}
          onWindowScaleChange={onWindowScaleChange}
          spriteFramings={spriteFramings}
          spriteOffsetX={spriteOffsetX}
          spriteOffsetY={spriteOffsetY}
          sprites={sprites}
          spriteScales={spriteScales}
          windowScale={windowScale}
        />
        <PluginInlineSections
          className="chat-config-dialog__plugin-sections"
          context={resolvedContext}
          enabled={open}
          entityId={sessionId || undefined}
          entityType="chat-session"
          extra={resolvedContext.extra}
          page="chat-config"
        />
        <PluginSlot context={resolvedContext} onOpenPluginPage={onOpenPluginPage} slot="chat-toolbar" />
      </div>
    </ChatStageModal>
  );
}
