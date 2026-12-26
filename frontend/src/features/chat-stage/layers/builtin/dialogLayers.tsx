import type { TranslateFn } from "../../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../../shared/platform/runtimeTarget";
import { layerClassName } from "../../chatStageUtils";
import { DialogStageControls } from "../../components/DialogStageControls";
import { DialogLayer, OptionsLayer, ToolConfirmationLayer } from "../../components/StageLayers";
import type { ChatStagePageController } from "../../controllers/useChatStagePageController";
import { runtimeSpriteFraming } from "../../runtimeConfig";
import { speakerPortraitForDialog } from "../../state/speakerPortrait";
import { playerPortraitForDialog } from "../../state/text";
import { buildChatStagePluginContext, defineBuiltinStageLayers, isChatHiddenForVideoCall } from "../builtinContract";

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
              agentWork: isDesktopOnlyFeaturesHidden() ? undefined : modals.agentWork,
              disabled: viewModel.inputDisabled,
              onPickAttachments: attachments.pickAttachments,
              onTakePhoto: modals.openCameraCapture,
              voice: !stage.standalone,
            }
          : undefined
      }
      pluginContext={buildChatStagePluginContext(controller)}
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

export const stageLayers = defineBuiltinStageLayers(({ controller, speakerPortraitCharacters = [], t }) => {
  const { composer, dialogPlayback, historyReplay, modals, pluginOverlay, runtime, stage, state, viewModel } =
    controller;
  const hideChatForVideoCall = isChatHiddenForVideoCall(controller);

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
                pluginContext={buildChatStagePluginContext(controller)}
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
  ];
});
