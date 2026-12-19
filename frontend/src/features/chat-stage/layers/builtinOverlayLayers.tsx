import type { Character } from "../../../entities/config/types";
import type { TranslateFn } from "../../../shared/i18n";
import type { PluginActionRunContext } from "../../../shared/platform/types";
import { DialogStageControls } from "../components/DialogStageControls";
import { InputLayer } from "../components/InputLayer";
import { MiniAvatarStage } from "../components/MiniAvatarStage";
import { DialogLayer, OptionsLayer, ToolConfirmationLayer } from "../components/StageLayers";
import { VideoCallOverlay } from "../components/VideoCallOverlay";
import { layerClassName } from "../chatStageUtils";
import type { ChatStagePageController } from "../controllers/useChatStagePageController";
import { ReplayControls } from "../replay/ReplayControls";
import { runtimeSpriteFraming } from "../runtimeConfig";
import { playerPortraitForDialog } from "../state/text";
import { speakerPortraitForDialog } from "../state/speakerPortrait";
import { buildBuiltinDrawerModalLayers } from "./builtinDrawerModalLayers";
import type { StageLayerDefinition } from "./types";

function renderDialogToolbar(controller: ChatStagePageController, t: TranslateFn) {
  const {
    attachments,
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
  return (
    <DialogStageControls
      asrEnabled={viewModel.asrEnabled}
      auto={runtime.runtimeConfig.auto}
      autoOutfitSwitch={state.autoOutfitSwitch ?? true}
      behaviorId={viewModel.behavior?.behaviorId}
      bgmVolume={runtime.runtimeConfig.bgmVolume}
      collapse={viewModel.layers.options}
      closeLabel={t(desktop.standaloneDesktopWindow ? "desktop.titlebar.close" : "chat.toolbar.close")}
      configOpen={modals.toolbarConfigOpen}
      effectVolume={runtime.runtimeConfig.effectVolume}
      hidden={!stage.dialogSurfaceVisible}
      hideCloseButton={desktop.standaloneDesktopWindow}
      locked={modals.dialogControlsLocked}
      longPressTalk={runtime.runtimeConfig.longPressTalk}
      memoryMode={state.memoryMode}
      mobile={stage.mobileStageActive}
      onAutoChange={runtime.setAuto}
      onBgmVolumeChange={runtime.updateBgmVolume}
      onCancelBatch={() => void commands.sendCommand({ type: "cancel-input-batch" })}
      onCloseSurface={desktop.closeSurface}
      onCommand={commands.sendCommand}
      onConfigOpenChange={modals.setToolbarConfigOpen}
      onEditConversation={() => modals.setConversationEditorOpen(true)}
      onEffectVolumeChange={runtime.updateEffectVolume}
      onFlushBatch={() => void commands.sendCommand({ type: "flush-input-batch" })}
      onLockedChange={modals.setDialogControlsLocked}
      onLongPressTalkChange={runtime.updateLongPressTalk}
      onOpenHistory={historyReplay.openHistoryDialog}
      onOpenPluginPage={pluginOverlay.openPluginPage}
      onOpenScreenSettings={() => screenShare.setScreenSettingsOpen(true)}
      onToggleScreenShare={
        stage.remoteMobileAccess || stage.standalone || stage.mobileTarget
          ? undefined
          : screenShare.handleToggleScreenShare
      }
      onToggleVideoCall={stage.standaloneRuntime ? undefined : screenShare.handleToggleVideoCall}
      onTurnOptionsChange={composer.updateTurnOptions}
      outfitCatalog={state.outfitCatalog}
      outfits={state.outfits}
      phoneBar={
        stage.phoneLayoutActive
          ? {
              disabled: viewModel.inputDisabled,
              onPickAttachments: attachments.pickAttachments,
              onTakePhoto: modals.openCameraCapture,
              voice: !stage.standalone,
            }
          : undefined
      }
      pluginContext={pluginContext}
      screenShareStarting={screenShare.screenShareStarting || screenShare.screenSharePreflightOpen}
      screenSharing={screenShare.screenSharing}
      sessionId={state.sessionId}
      showAsrControl={!viewModel.layers.input && !stage.standalone}
      turnOptions={state.turnOptions}
      turnState={state.turnState}
      videoCallActive={screenShare.videoCall.active}
      videoCallStarting={screenShare.videoCall.starting}
    />
  );
}

export function buildBuiltinOverlayLayers(
  controller: ChatStagePageController,
  t: TranslateFn,
  speakerPortraitCharacters: readonly Character[] = [],
): StageLayerDefinition[] {
  const {
    attachments,
    commands,
    composer,
    desktop,
    dialogPlayback,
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
  const hideChatForVideoCall =
    (screenShare.videoCall.active || screenShare.videoCall.starting) && !screenShare.videoCallChatExpanded;

  return [
    {
      builtinId: "dialog-stack",
      id: "builtin:dialog-stack",
      keepMountedWhenHidden: true,
      order: 40,
      pointerMode: "hitbox",
      render: ({ hidden }) => {
        const dialogToolbar = renderDialogToolbar(controller, t);
        return (
          <div aria-hidden={hidden} className={layerClassName("dialog-stack", hidden)} hidden={hidden}>
            {stage.miniAvatarActive ? null : viewModel.layers.options ? (
              <>
                {viewModel.toolConfirmation ? (
                  <ToolConfirmationLayer
                    confirmation={viewModel.toolConfirmation}
                    onResolve={composer.resolveToolConfirmation}
                  />
                ) : (
                  <OptionsLayer
                    hidden={false}
                    onSelect={composer.submitOption}
                    options={viewModel.options}
                    readOnly={historyReplay.replaying}
                    selectedIndex={state.replaySelectedIndex}
                  />
                )}
                {!runtime.dialogToolbarDetached && !historyReplay.activeReplay ? (
                  <div className="dialog-layer__toolbar">{dialogToolbar}</div>
                ) : null}
              </>
            ) : (
              <DialogLayer
                canAdvance={
                  viewModel.layers.dialog && !dialogPlayback.typingDialog && dialogPlayback.dialogTotalCharacters > 0
                }
                characterName={viewModel.dialogCharacterName}
                hidden={!viewModel.layers.dialog || hidden}
                htmlNodes={dialogPlayback.displayedDialog.nodes}
                onAdvance={dialogPlayback.advanceDialog}
                onOpenPluginPage={pluginOverlay.openPluginPage}
                onSkip={dialogPlayback.typingDialog ? dialogPlayback.advanceDialog : undefined}
                playerPortrait={playerPortraitForDialog(
                  state.playerPortrait,
                  viewModel.dialogCharacterName,
                  viewModel.dialogText,
                )}
                pluginContext={pluginContext}
                readOnly={historyReplay.replaying}
                speakerAttention={
                  viewModel.status === "speaking" || viewModel.status === "streaming" || dialogPlayback.typingDialog
                    ? "responding"
                    : viewModel.thinkingCharacterName &&
                        viewModel.thinkingCharacterName === viewModel.dialogCharacterName
                      ? "thinking"
                      : "idle"
                }
                speakerPortrait={
                  runtime.speakerPortraitEnabled
                    ? speakerPortraitForDialog(
                        stage.stageSprites.length < viewModel.sprites.length
                          ? [
                              ...stage.stageSprites,
                              ...viewModel.sprites.filter((candidate) => !stage.stageSprites.includes(candidate)),
                            ]
                          : stage.stageSprites,
                        viewModel.dialogCharacterName,
                        {
                          characters: speakerPortraitCharacters,
                          runtimeFramingForSprite: (sprite, index) =>
                            runtimeSpriteFraming(runtime.runtimeConfig, sprite, index),
                        },
                      )
                    : null
                }
                text={dialogPlayback.typingDialog ? dialogPlayback.displayedDialog.text : viewModel.dialogText}
                textDirection={runtime.dialogTextDirection}
                toolbar={runtime.dialogToolbarDetached || historyReplay.activeReplay ? undefined : dialogToolbar}
                typing={dialogPlayback.typingDialog}
              />
            )}
          </div>
        );
      },
      slot: "dialog",
      source: "builtin",
      visible: ({ miniAvatarActive }) => stage.dialogSurfaceVisible && !miniAvatarActive && !hideChatForVideoCall,
    },
    {
      builtinId: "dialog-toolbar",
      id: "builtin:dialog-toolbar",
      modes: { miniAvatar: false },
      order: 70,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <div
          aria-hidden={hidden}
          className={layerClassName("dialog-toolbar-layer", hidden)}
          data-chat-stage-hitbox="true"
          data-locked={modals.dialogControlsLocked ? "true" : "false"}
          data-placement={runtime.dialogToolbarPlacement}
          data-reveal={runtime.dialogToolbarReveal}
          hidden={hidden}
          ref={stage.dialogToolbarLayerRef}
        >
          {renderDialogToolbar(controller, t)}
        </div>
      ),
      slot: "dialog",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        !miniAvatarActive &&
        !hideChatForVideoCall &&
        runtime.dialogToolbarDetached &&
        !historyReplay.activeReplay &&
        stage.dialogSurfaceVisible,
    },
    {
      builtinId: "input",
      id: "builtin:input",
      modes: { miniAvatar: false },
      order: 50,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <InputLayer
          asrEnabled={viewModel.asrEnabled}
          asrLoading={viewModel.asrLoading}
          asrRunning={viewModel.asrRunning}
          attachments={viewModel.inputAttachments}
          autoHide={
            !historyReplay.replaying && runtime.runtimeConfig.immersiveMode && runtime.runtimeConfig.autoHideInput
          }
          batchEnabled={state.turnOptions.batchEnabled}
          disabled={Boolean(historyReplay.activeReplay) || viewModel.inputDisabled}
          hidden={hidden}
          inputLayout={runtime.inputLayout}
          phoneRow={stage.phoneLayoutActive}
          locked={historyReplay.replaying}
          onChange={composer.setDraft}
          onCommand={commands.sendCommand}
          onDropFiles={attachments.handleDropFiles}
          onFlushBatch={() => commands.sendCommand({ type: "flush-input-batch" })}
          onInputActivity={composer.updateInputActivity}
          onOpenPluginPage={pluginOverlay.openPluginPage}
          onPickAttachments={attachments.pickAttachments}
          onRemoveAttachment={attachments.removeAttachment}
          onSubmit={composer.submit}
          onTakePhoto={modals.openCameraCapture}
          onTakeScreenshot={stage.mobileTarget || stage.remoteMobileAccess ? undefined : modals.openScreenshotCapture}
          pluginContext={pluginContext}
          previousMessages={composer.recentInputs}
          replayProgress={state.replay}
          submitDisabled={attachments.attachmentUploadPending}
          value={viewModel.inputDraft}
        />
      ),
      slot: "controls",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        !miniAvatarActive && !hideChatForVideoCall && (viewModel.layers.input || historyReplay.replaying),
    },
    {
      builtinId: "replay-bar",
      id: "builtin:replay-bar",
      modes: { miniAvatar: false },
      order: 60,
      pointerMode: "hitbox",
      render: () =>
        historyReplay.activeReplay ? (
          // It stands in for the toolbar, so it carries the toolbar's placement: the dock keeps its shape.
          <div
            className="chat-replay-layer"
            data-chat-stage-hitbox="true"
            data-placement={runtime.dialogToolbarPlacement}
          >
            <ReplayControls
              onExit={historyReplay.exitReplay}
              progress={state.replay}
              replay={historyReplay.activeReplay}
            />
          </div>
        ) : null,
      slot: "controls",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        !miniAvatarActive && !hideChatForVideoCall && Boolean(historyReplay.activeReplay),
    },
    {
      builtinId: "mini-avatar",
      id: "builtin:mini-avatar",
      modes: { cg: true, miniAvatar: true, replay: true },
      order: 90,
      pointerMode: "hitbox",
      render: () => (
        <MiniAvatarStage
          asrEnabled={viewModel.asrEnabled}
          asrLoading={viewModel.asrLoading}
          asrRunning={viewModel.asrRunning}
          attachments={viewModel.inputAttachments}
          autoPlay={runtime.runtimeConfig.auto}
          batchEnabled={state.turnOptions.batchEnabled}
          busyText={viewModel.busyText}
          canAdvance={
            (viewModel.status === "speaking" ||
              viewModel.status === "streaming" ||
              Boolean(viewModel.story) ||
              viewModel.behavior?.stagePolicy?.playbackEndAction === "auto_advance") &&
            viewModel.layers.dialog &&
            !dialogPlayback.typingDialog &&
            dialogPlayback.dialogTotalCharacters > 0
          }
          dialogCharacterName={viewModel.dialogCharacterName}
          dialogText={dialogPlayback.typingDialog ? dialogPlayback.displayedDialog.text : viewModel.dialogText}
          dialogVisible={viewModel.layers.dialog}
          dockSide={desktop.miniDockSide}
          inputDisabled={viewModel.inputDisabled}
          inputValue={viewModel.inputDraft}
          locked={historyReplay.replaying}
          longPressTalk={runtime.runtimeConfig.longPressTalk}
          miniInputShortcut={runtime.runtimeConfig.miniInputShortcut}
          notificationText={viewModel.notificationText}
          notificationVisible={viewModel.layers.notification}
          onAdvance={dialogPlayback.advanceDialog}
          onAutoPlayChange={runtime.setAuto}
          onChangeInput={composer.setDraft}
          onCommand={commands.sendCommand}
          onDesktopDragEnd={desktop.syncDesktopMiniDockSide}
          onDropFiles={attachments.handleDropFiles}
          onExitMiniMode={desktop.exitMiniAvatarMode}
          onFlushBatch={() => commands.sendCommand({ type: "flush-input-batch" })}
          onInputActivity={composer.updateInputActivity}
          onInputPinnedChange={desktop.setMiniInputPinned}
          onLongPressTalkChange={runtime.updateLongPressTalk}
          onPickAttachments={attachments.pickAttachments}
          onRemoveAttachment={attachments.removeAttachment}
          onResolveToolConfirmation={composer.resolveToolConfirmation}
          onSelectOption={composer.submitOption}
          onSubmit={composer.submit}
          onToggleScreenShare={
            stage.remoteMobileAccess || stage.standalone || stage.mobileTarget
              ? undefined
              : screenShare.handleToggleScreenShare
          }
          onToggleVideoCall={stage.standaloneRuntime ? undefined : screenShare.handleToggleVideoCall}
          options={viewModel.options}
          optionsVisible={viewModel.layers.options}
          playerPortrait={playerPortraitForDialog(
            state.playerPortrait,
            viewModel.dialogCharacterName,
            viewModel.dialogText,
          )}
          previousMessages={composer.recentInputs}
          runtimeFramingForSprite={(sprite, index) => runtimeSpriteFraming(runtime.runtimeConfig, sprite, index)}
          screenShareStarting={screenShare.screenShareStarting || screenShare.screenSharePreflightOpen}
          screenSharing={screenShare.screenSharing}
          shortcutDisabled={stage.modalOpen}
          spriteReaction={viewModel.spriteReaction}
          sprites={stage.stageSprites}
          standaloneDesktopWindow={desktop.standaloneDesktopWindow}
          status={viewModel.status}
          submitDisabled={attachments.attachmentUploadPending}
          thinkingCharacterName={viewModel.thinkingCharacterName}
          toolConfirmation={viewModel.toolConfirmation}
          typing={dialogPlayback.typingDialog}
          userDisplayName={viewModel.userDisplayName}
          videoCallActive={screenShare.videoCall.active}
          videoCallStarting={screenShare.videoCall.starting}
        />
      ),
      slot: "chrome",
      source: "builtin",
      visible: ({ miniAvatarActive }) => miniAvatarActive,
    },
    {
      builtinId: "video-call",
      id: "builtin:video-call",
      modes: { miniAvatar: false },
      order: 80,
      pointerMode: "hitbox",
      render: () => {
        const activeDraft = viewModel.asrRunning && viewModel.inputDraft.trim() ? viewModel.inputDraft.trim() : "";
        const dialogLine = (
          dialogPlayback.typingDialog ? dialogPlayback.displayedDialog.text : viewModel.dialogText
        ).trim();
        const reactionLine = viewModel.spriteReaction?.text?.trim() || "";
        const callerName =
          viewModel.thinkingCharacterName || viewModel.dialogCharacterName || stage.stageSprites[0]?.label || "";
        const liveSubtitleSpeaker = activeDraft
          ? viewModel.userDisplayName
          : reactionLine && viewModel.status !== "speaking" && viewModel.status !== "streaming"
            ? viewModel.spriteReaction?.characterName || callerName
            : viewModel.dialogCharacterName || callerName;
        const liveSubtitleText = activeDraft
          ? activeDraft
          : reactionLine && viewModel.status !== "speaking" && viewModel.status !== "streaming"
            ? reactionLine
            : dialogLine;
        const micEnabled = Boolean(viewModel.asrEnabled || viewModel.asrRunning || viewModel.asrLoading);
        return (
          <VideoCallOverlay
            active={screenShare.videoCall.active}
            bindPreviewVideo={screenShare.videoCall.bindPreviewVideo}
            callStartedAt={screenShare.videoCall.callStartedAt}
            cameraEnabled={screenShare.videoCall.cameraEnabled}
            characterName={callerName}
            chatExpanded={screenShare.videoCallChatExpanded}
            facingMode={screenShare.videoCall.facingMode}
            liveSubtitleSpeaker={liveSubtitleSpeaker}
            liveSubtitleText={liveSubtitleText}
            micDisabled={Boolean(historyReplay.replaying || (stage.standalone && !stage.remoteMobileAccess))}
            micEnabled={micEnabled}
            onFlipCamera={() => void screenShare.videoCall.flipCamera()}
            onHangUp={screenShare.videoCall.stopCall}
            onToggleCamera={screenShare.videoCall.toggleCamera}
            onToggleChatExpanded={() => screenShare.setVideoCallChatExpanded((current) => !current)}
            onToggleMic={() => void commands.sendCommand({ type: micEnabled ? "pause-asr" : "resume-asr" })}
            starting={screenShare.videoCall.starting}
            switchingCamera={screenShare.videoCall.switchingCamera}
          />
        );
      },
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        !miniAvatarActive && (screenShare.videoCall.active || screenShare.videoCall.starting),
    },
    ...buildBuiltinDrawerModalLayers(controller, t),
  ];
}
