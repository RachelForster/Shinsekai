import { VideoCallOverlay } from "../../components/VideoCallOverlay";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(
  ({ controller: { commands, dialogPlayback, historyReplay, screenShare, stage, viewModel } }) => ({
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
  }),
);
