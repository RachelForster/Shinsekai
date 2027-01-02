import { CameraCaptureDialog } from "../../components/CameraCaptureDialog";
import { ChatScreenshotDialog } from "../../components/ChatScreenshotDialog";
import { defineBuiltinStageLayers } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(({ controller: { modals, screenShare, stage } }) => [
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
        onFlipExternalCamera={screenShare.videoCall.active ? () => void screenShare.videoCall.flipCamera() : undefined}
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
]);
