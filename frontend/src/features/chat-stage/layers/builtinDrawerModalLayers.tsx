import type { TranslateFn } from "../../../shared/i18n";
import type { PluginActionRunContext } from "../../../shared/platform/types";
import { CameraCaptureDialog } from "../components/CameraCaptureDialog";
import { ChatConfigDialog } from "../components/ChatConfigDialog";
import { ChatScreenshotDialog } from "../components/ChatScreenshotDialog";
import { HistoryDialog } from "../components/HistoryDialog";
import { NovelChapterDrawer, parseNovelHud } from "../components/NovelChapterDrawer";
import { ScreenSharePreflightDialog } from "../components/ScreenSharePreflightDialog";
import { ScreenShareSettingsDialog } from "../components/ScreenShareSettingsDialog";
import { StoryDebugPanel } from "../components/StoryDebugPanel";
import type { ChatStagePageController } from "../controllers/useChatStagePageController";
import { HistoryExportDialog } from "../replay/HistoryExportDialog";
import { emptyChatState } from "../state/initialState";
import type { StageLayerDefinition } from "./types";

export function buildBuiltinDrawerModalLayers(
  controller: ChatStagePageController,
  _t?: TranslateFn,
): StageLayerDefinition[] {
  const {
    commands,
    composer,
    desktop,
    historyReplay,
    modals,
    pluginOverlay,
    runtime,
    screenShare,
    stage,
    state,
    viewModel,
  } = controller;

  const pluginContext: PluginActionRunContext = {
    entityId: state.sessionId || undefined,
    entityType: "chat-session",
    extra: {
      behaviorId: viewModel.behavior?.behaviorId ?? "",
      sessionId: state.sessionId ?? "",
    },
    page: "chat-stage",
  };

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

  return [
    {
      builtinId: "story-debug",
      id: "builtin:story-debug",
      modes: { miniAvatar: false },
      order: 40,
      pointerMode: "hitbox",
      render: () => <StoryDebugPanel story={viewModel.story} />,
      slot: "drawer",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && Boolean(viewModel.story),
    },
    {
      builtinId: "novel-drawer",
      id: "builtin:novel-drawer",
      order: 20,
      pointerMode: "hitbox",
      render: () => (
        <NovelChapterDrawer
          behavior={viewModel.behavior!}
          onClose={() => modals.setNovelDrawerOpen(false)}
          onSelectChapter={(chapterIndex) => {
            const commandId =
              typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                ? crypto.randomUUID()
                : `jump-${Date.now()}`;
            modals.setNovelDrawerOpen(false);
            void commands.sendCommand({
              payload: {
                action: "jump_chapter",
                commandId,
                expectedStateVersion: viewModel.behavior!.stateVersion,
                payload: { chapterIndex },
              },
              type: "behavior-command",
            });
          }}
          open={modals.novelDrawerOpen}
        />
      ),
      slot: "drawer",
      source: "builtin",
      visible: () => Boolean(viewModel.behavior && parseNovelHud(viewModel.behavior) && modals.novelDrawerOpen),
    },
    {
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
          pluginContext={pluginContext}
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
    },
    {
      builtinId: "history-dialog",
      id: "builtin:history-dialog",
      order: 80,
      pointerMode: "hitbox",
      render: () => (
        <>
          <HistoryDialog
            behaviorId={viewModel.behavior?.behaviorId}
            entries={state.historyEntries ?? []}
            loading={commands.historyLoading}
            onClear={() => void commands.sendCommand({ type: "clear-history" })}
            onClose={historyReplay.closeHistoryDialog}
            onExportImage={(blob) => historyReplay.exportHistory(blob, "png")}
            onOpenPluginPage={pluginOverlay.openPluginPage}
            onRefresh={() => {
              void commands.refreshHistory();
            }}
            onReplayVoice={(voiceId) => void historyReplay.replayHistoryVoice(voiceId)}
            onRevert={(userIndex) => historyReplay.setConfirmRevertUserIndex(userIndex)}
            onSaveVoice={(voiceId) => void commands.sendCommand({ payload: voiceId, type: "save-history-voice" })}
            onStartReplay={historyReplay.startReplay}
            onToggleVoiceArchive={(enabled) =>
              void commands.sendCommand({ payload: enabled, type: "set-voice-archive" })
            }
            onVnExportOpenChange={historyReplay.setHistoryVnExportOpen}
            open={historyReplay.historyDialogOpen && !historyReplay.historyExport}
            recordAudio={historyReplay.recordReplayAudio}
            replayDisabled={stage.replayDisabled}
            sessionId={state.sessionId}
            userDisplayName={viewModel.userDisplayName}
            voiceArchiveEnabled={state.voiceArchiveEnabled === true}
          />
          {historyReplay.historyExport ? (
            <HistoryExportDialog
              onClose={() => historyReplay.setHistoryExport(undefined)}
              result={historyReplay.historyExport}
            />
          ) : null}
        </>
      ),
      slot: "drawer",
      source: "builtin",
      visible: () => historyReplay.historyDialogOpen || Boolean(historyReplay.historyExport),
    },
    {
      builtinId: "screen-share-settings",
      id: "builtin:screen-share-settings",
      order: 85,
      pointerMode: "hitbox",
      render: () => (
        <ScreenShareSettingsDialog
          capturePaused={screenShare.capturePaused}
          currentScene={state.perception?.rpCache?.currentScene}
          framePrivacy={state.perception?.framePrivacy}
          ocrEnabled={Boolean(state.perception?.ocrEnabled)}
          onCapturePausedChange={screenShare.setCapturePaused}
          onClose={() => screenShare.setScreenSettingsOpen(false)}
          onScopeChange={screenShare.changeOcrScope}
          playbackAudio={screenShare.playbackAudio}
          proactiveEnabled={state.perception?.proactiveEnabled ?? true}
          scope={screenShare.ocrScope}
          stream={screenShare.screenShareStream!}
        />
      ),
      slot: "drawer",
      source: "builtin",
      visible: () => Boolean(screenShare.screenSettingsOpen && screenShare.screenShareStream),
    },
    {
      builtinId: "screen-share-preflight",
      id: "builtin:screen-share-preflight",
      order: 70,
      pointerMode: "hitbox",
      render: () => (
        <ScreenSharePreflightDialog
          errorDetail={screenShare.screenSharePreflight.errorDetail}
          errorKind={screenShare.screenSharePreflight.errorKind}
          health={screenShare.screenSharePreflight.health}
          installingPackage={screenShare.screenSharePreflight.installingPackage}
          localServer={screenShare.screenSharePreflight.localServer}
          mode={screenShare.preflightMode}
          onCancel={screenShare.screenSharePreflight.close}
          onPrepareAndStart={() => void screenShare.screenSharePreflight.prepareAndStart()}
          onProceedToShare={screenShare.screenSharePreflight.proceedToShare}
          onRetry={() => void screenShare.screenSharePreflight.retry()}
          open={screenShare.screenSharePreflightOpen}
          phase={screenShare.screenSharePreflight.phase}
          setup={screenShare.screenSharePreflight.setup}
          setupTask={screenShare.screenSharePreflight.setupTask}
          status={screenShare.screenSharePreflight.status}
        />
      ),
      slot: "modal",
      source: "builtin",
      visible: () => screenShare.screenSharePreflightOpen,
    },
    {
      blocksStageShortcuts: true,
      builtinId: "camera-capture",
      id: "builtin:camera-capture",
      modes: { miniAvatar: false },
      order: 75,
      pointerMode: "hitbox",
      render: () => (
        <CameraCaptureDialog
          externalActive={screenShare.videoCall.active}
          externalCameraEnabled={screenShare.videoCall.cameraEnabled}
          externalFacingMode={screenShare.videoCall.facingMode}
          externalStream={screenShare.videoCall.active ? screenShare.videoCall.previewStream : null}
          externalSwitchingCamera={screenShare.videoCall.switchingCamera}
          initialFacingMode={
            stage.mobileStageActive || stage.mobileTarget || stage.remoteMobileAccess ? "environment" : "user"
          }
          onClose={modals.closeCameraCapture}
          onConfirm={modals.handleCapturedPhoto}
          onEnableExternalCamera={
            screenShare.videoCall.active
              ? () => {
                  if (!screenShare.videoCall.cameraEnabled) {
                    screenShare.videoCall.toggleCamera();
                  }
                }
              : undefined
          }
          onFlipExternalCamera={
            screenShare.videoCall.active ? () => void screenShare.videoCall.flipCamera() : undefined
          }
          open={modals.cameraCaptureOpen}
        />
      ),
      slot: "modal",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && modals.cameraCaptureOpen,
    },
    {
      blocksStageShortcuts: true,
      builtinId: "screenshot-capture",
      id: "builtin:screenshot-capture",
      modes: { miniAvatar: false },
      order: 76,
      pointerMode: "hitbox",
      render: () => (
        <ChatScreenshotDialog
          externalStream={screenShare.screenSharing ? screenShare.screenShareStream : null}
          initialCapture={modals.initialScreenshotCapture}
          onClose={modals.closeScreenshotCapture}
          onConfirm={modals.handleCapturedScreenshot}
          open={modals.screenshotCaptureOpen}
        />
      ),
      slot: "modal",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && modals.screenshotCaptureOpen,
    },
  ];
}
