import { ChatConfigDialog } from "../../components/ChatConfigDialog";
import { emptyChatState } from "../../state/initialState";
import { buildChatStagePluginContext, defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller }) => {
  const { commands, composer, desktop, modals, pluginOverlay, runtime, stage, state, viewModel } = controller;

  // The panel also holds the sending options, which live with the chat instead of this device's stage.
  const resetAllSettings = () => {
    const previous = state.turnOptions;
    const defaults = emptyChatState.turnOptions;
    const turnOptionsChanged =
      previous.batchEnabled !== defaults.batchEnabled ||
      previous.batchIdleSeconds !== defaults.batchIdleSeconds ||
      previous.interruptEnabled !== defaults.interruptEnabled;
    const undoPanelSettings = runtime.resetPanelSettings();
    if (turnOptionsChanged) composer.updateTurnOptions({ ...defaults });
    return () => {
      undoPanelSettings();
      if (turnOptionsChanged) composer.updateTurnOptions(previous);
    };
  };

  return {
    builtinId: "config-dialog",
    id: "builtin:config-dialog",
    order: 60,
    pointerMode: "hitbox",
    render: () => (
      <ChatConfigDialog
        alwaysOnTop={runtime.runtimeConfig.alwaysOnTop}
        autoHideInput={runtime.runtimeConfig.autoHideInput}
        autoHideTopTools={runtime.runtimeConfig.autoHideTopTools}
        behaviorId={viewModel.behavior?.behaviorId}
        configThemeColor={runtime.runtimeConfig.configThemeColor}
        configUseMainThemeColor={runtime.runtimeConfig.configUseMainThemeColor}
        dialogFill={runtime.runtimeConfig.dialogFill}
        dialogOpacity={runtime.runtimeConfig.dialogOpacity}
        dialogScale={runtime.runtimeConfig.dialogScale}
        dialogText={runtime.runtimeConfig.dialogText}
        dialogWidthPct={runtime.runtimeConfig.dialogWidthPct}
        effectiveDialogText={runtime.effectiveDialogText}
        effectiveNameText={runtime.effectiveNameText}
        immersiveMode={runtime.runtimeConfig.immersiveMode}
        phoneLayout={stage.phoneLayoutActive}
        mainThemeColor={runtime.mainThemeColor}
        miniInputShortcut={runtime.runtimeConfig.miniInputShortcut}
        nameText={runtime.runtimeConfig.nameText}
        onAlwaysOnTopChange={runtime.updateAlwaysOnTop}
        onAutoHideInputChange={runtime.updateAutoHideInput}
        onAutoHideTopToolsChange={runtime.updateAutoHideTopTools}
        onClose={() => modals.setToolbarConfigOpen(false)}
        onCommand={commands.sendCommand}
        onConfigThemeColorChange={runtime.updateConfigThemeColor}
        onConfigUseMainThemeColorChange={runtime.updateConfigUseMainThemeColor}
        onDialogFillChange={runtime.updateDialogFill}
        onDialogOpacityChange={runtime.updateDialogOpacity}
        onDialogScaleChange={runtime.updateDialogScale}
        onDialogWidthPctChange={runtime.updateDialogWidthPct}
        onImmersiveModeChange={runtime.updateImmersiveMode}
        onMiniInputShortcutChange={runtime.updateMiniInputShortcut}
        onOpenPluginPage={pluginOverlay.openPluginPage}
        onResetAll={resetAllSettings}
        onResetThemeAppearance={runtime.resetThemeAppearance}
        onSpriteFramingChange={runtime.updateSpriteFraming}
        onSpriteOffsetXChange={runtime.updateSpriteOffsetX}
        onSpriteOffsetYChange={runtime.updateSpriteOffsetY}
        onSpriteScaleChange={runtime.updateSpriteScale}
        onTextSpeedChange={runtime.updateTextSpeed}
        onTextStyleChange={runtime.updateTextStyle}
        onTurnOptionsChange={composer.updateTurnOptions}
        onWindowScaleChange={runtime.updateWindowScale}
        open={modals.toolbarConfigOpen}
        pluginContext={buildChatStagePluginContext(controller)}
        sessionId={state.sessionId}
        spriteFramings={runtime.runtimeConfig.spriteFramings}
        spriteOffsetX={runtime.runtimeConfig.spriteOffsetX}
        spriteOffsetY={runtime.runtimeConfig.spriteOffsetY}
        spriteScales={runtime.runtimeConfig.spriteScales}
        sprites={stage.stageSprites}
        textSpeed={runtime.typewriterCps}
        turnOptions={state.turnOptions}
        voiceLanguage={viewModel.voiceLanguage || "ja"}
        windowControlsAvailable={desktop.standaloneDesktopWindow}
        windowScale={runtime.runtimeConfig.windowScale}
      />
    ),
    slot: "drawer",
    source: "builtin",
    visible: () => modals.toolbarConfigOpen,
  };
});
