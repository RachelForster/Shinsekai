import { InputLayer } from "../../components/InputLayer";
import { ReplayControls } from "../../replay/ReplayControls";
import { buildChatStagePluginContext, defineBuiltinStageLayers, isChatHiddenForVideoCall } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(({ controller }) => {
  const { attachments, commands, composer, historyReplay, modals, pluginOverlay, runtime, stage, state, viewModel } =
    controller;
  const hideChatForVideoCall = isChatHiddenForVideoCall(controller);

  return [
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
            !stage.phoneLayoutActive &&
            !historyReplay.replaying &&
            runtime.runtimeConfig.immersiveMode &&
            runtime.runtimeConfig.autoHideInput
          }
          batchEnabled={state.turnOptions.batchEnabled}
          disabled={Boolean(historyReplay.activeReplay) || viewModel.inputDisabled}
          hidden={hidden}
          inputLayout={runtime.inputLayout}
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
          phoneRow={stage.phoneLayoutActive}
          pluginContext={buildChatStagePluginContext(controller)}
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
            data-placement={stage.phoneLayoutActive ? undefined : runtime.dialogToolbarPlacement}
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
  ];
});
