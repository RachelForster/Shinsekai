import { MiniAvatarStage } from "../../components/MiniAvatarStage";
import { runtimeSpriteFraming } from "../../runtimeConfig";
import { playerPortraitForDialog } from "../../state/text";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(
  ({
    controller: {
      attachments,
      commands,
      composer,
      desktop,
      dialogPlayback,
      historyReplay,
      runtime,
      screenShare,
      stage,
      state,
      viewModel,
    },
  }) => ({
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
        sessionId={state.sessionId}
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
        watchingNotice={viewModel.watchingNotice}
      />
    ),
    slot: "chrome",
    source: "builtin",
    visible: ({ miniAvatarActive }) => miniAvatarActive,
  }),
);
