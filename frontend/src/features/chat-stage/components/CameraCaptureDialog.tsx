import { CameraOff, Check, LoaderCircle, RefreshCw, RotateCcw, SwitchCamera } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { Button, IconButton } from "../../../shared/ui";
import type { CameraFacingMode } from "../hooks/cameraMedia";
import { useCameraPhotoCapture } from "../hooks/useCameraPhotoCapture";
import { ChatStageModal } from "./ChatStageModal";
import "./CameraCaptureDialog.css";

export interface CameraCaptureDialogProps {
  externalActive?: boolean;
  externalCameraEnabled?: boolean;
  externalFacingMode?: CameraFacingMode;
  externalStream?: MediaStream | null;
  externalSwitchingCamera?: boolean;
  initialFacingMode: CameraFacingMode;
  onClose: () => void;
  onConfirm: (file: File) => void;
  onEnableExternalCamera?: () => void | Promise<void>;
  onFlipExternalCamera?: () => void | Promise<void>;
  open: boolean;
}

export function CameraCaptureDialog({
  externalActive,
  externalCameraEnabled = true,
  externalFacingMode,
  externalStream = null,
  externalSwitchingCamera = false,
  initialFacingMode,
  onClose,
  onConfirm,
  onEnableExternalCamera,
  onFlipExternalCamera,
  open,
}: CameraCaptureDialogProps) {
  const { t } = useI18n();
  const usingExternalCamera = externalActive ?? Boolean(externalStream);
  const {
    bindVideoRef,
    canRetry,
    capturedPhoto,
    captureErrorKey,
    capturing,
    errorKey,
    facingMode,
    flipCamera,
    markVideoReady,
    phase,
    retake,
    retry,
    switchingCamera,
    takePhoto,
    videoReady,
  } = useCameraPhotoCapture({
    externalActive,
    externalCameraEnabled,
    externalFacingMode,
    externalStream,
    externalSwitchingCamera,
    initialFacingMode,
    onEnableExternalCamera,
    onFlipExternalCamera,
    open,
  });

  if (!open) {
    return null;
  }

  const showLiveFeed = phase === "starting" || phase === "live";
  const canCapture = phase === "live" && videoReady && !switchingCamera && !capturing;
  const canFlip =
    phase === "live" && !switchingCamera && !capturing && (!usingExternalCamera || Boolean(onFlipExternalCamera));

  return (
    <ChatStageModal
      backdropClassName="camera-capture-backdrop"
      closeLabel={t("common.close")}
      dialogClassName="camera-capture-dialog"
      dialogId="chat-stage-dialog-camera"
      labelledBy="camera-capture-dialog-title"
      onClose={onClose}
      open={open}
      title={t("chat.camera.title")}
    >
      <div className="camera-capture__body">
        <div className="camera-capture__stage" data-phase={phase}>
          <video
            aria-label={t("chat.videoCall.selfPreview")}
            autoPlay
            className="camera-capture__video"
            data-mirrored={facingMode === "user" ? "true" : "false"}
            hidden={!showLiveFeed}
            muted
            onCanPlay={markVideoReady}
            onLoadedData={markVideoReady}
            playsInline
            ref={bindVideoRef}
          />
          {showLiveFeed ? (
            <span className="camera-capture__badge">
              {t(facingMode === "user" ? "chat.videoCall.frontCamera" : "chat.videoCall.backCamera")}
            </span>
          ) : null}
          {phase === "starting" || switchingCamera ? (
            <div className="camera-capture__status-overlay" role="status">
              <LoaderCircle aria-hidden className="camera-capture__spinner" />
              <span>{t("chat.camera.starting")}</span>
            </div>
          ) : null}
          {phase === "preview" && capturedPhoto ? (
            <img alt={t("chat.camera.previewAlt")} className="camera-capture__preview" src={capturedPhoto.previewUrl} />
          ) : null}
          {phase === "error" && errorKey ? (
            <div className="camera-capture__error-state" role="alert">
              <CameraOff aria-hidden className="camera-capture__error-icon" />
              <p className="camera-capture__error-text">{t(errorKey)}</p>
            </div>
          ) : null}
        </div>

        {captureErrorKey ? (
          <p className="camera-capture__inline-error" role="alert">
            {t(captureErrorKey)}
          </p>
        ) : null}

        <div className="camera-capture__controls" data-phase={phase}>
          {showLiveFeed ? (
            <>
              <Button className="camera-capture__side-action" onClick={onClose} variant="ghost">
                {t("common.cancel")}
              </Button>
              <button
                aria-label={t("chat.camera.shutter")}
                className="camera-capture__shutter"
                disabled={!canCapture}
                onClick={() => void takePhoto()}
                type="button"
              >
                <span aria-hidden className="camera-capture__shutter-core" />
              </button>
              <IconButton
                className="camera-capture__flip"
                disabled={!canFlip}
                label={t("chat.camera.flipCamera")}
                onClick={() => void flipCamera()}
              >
                <SwitchCamera aria-hidden className="icon-button__icon" />
              </IconButton>
            </>
          ) : null}

          {phase === "preview" && capturedPhoto ? (
            <>
              <Button icon={<RotateCcw aria-hidden className="button__icon" />} onClick={retake}>
                {t("chat.camera.retake")}
              </Button>
              <Button
                icon={<Check aria-hidden className="button__icon" />}
                onClick={() => onConfirm(capturedPhoto.file)}
                variant="primary"
              >
                {t("chat.camera.usePhoto")}
              </Button>
            </>
          ) : null}

          {phase === "error" ? (
            <>
              <Button onClick={onClose} variant="ghost">
                {t("common.cancel")}
              </Button>
              {canRetry ? (
                <Button icon={<RefreshCw aria-hidden className="button__icon" />} onClick={retry} variant="primary">
                  {t("chat.camera.retry")}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </ChatStageModal>
  );
}
