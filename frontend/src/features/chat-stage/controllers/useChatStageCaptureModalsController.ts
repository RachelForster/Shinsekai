import { useCallback, useEffect, useRef, useState } from "react";

import { canAttemptDirectScreenCapture } from "../../../shared/media/directScreenCapture";
import { hasLiveVideoTrack, revokeScreenFrame } from "../../../shared/media/screenCapture";
import { createInitialDisplayCapture, type InitialDisplayCapture } from "../../../shared/ui";

export interface UseChatStageCaptureModalsControllerOptions {
  ensureAttachmentSlotAvailable: () => boolean;
  getExternalScreenStream?: () => MediaStream | null;
  handleDropFiles: (files: File[]) => void | Promise<void>;
  sessionClosedReason?: string | null;
}

export function useChatStageCaptureModalsController({
  ensureAttachmentSlotAvailable,
  getExternalScreenStream,
  handleDropFiles,
  sessionClosedReason,
}: UseChatStageCaptureModalsControllerOptions) {
  const [cameraCaptureOpen, setCameraCaptureOpen] = useState(false);
  const [screenshotCaptureOpen, setScreenshotCaptureOpen] = useState(false);
  const [initialScreenshotCapture, setInitialScreenshotCapture] = useState<InitialDisplayCapture | null>(null);

  const pendingCaptureRef = useRef<InitialDisplayCapture | null>(null);
  const getExternalScreenStreamRef = useRef(getExternalScreenStream);
  getExternalScreenStreamRef.current = getExternalScreenStream;

  const discardPendingScreenshotCapture = useCallback(() => {
    const previous = pendingCaptureRef.current;
    pendingCaptureRef.current = null;
    setInitialScreenshotCapture(null);
    if (previous && !previous.claimed) {
      void previous.promise.then(
        (frame) => revokeScreenFrame(frame),
        () => undefined,
      );
    }
  }, []);

  const openCameraCapture = useCallback(() => {
    if (!ensureAttachmentSlotAvailable()) {
      return;
    }
    discardPendingScreenshotCapture();
    setScreenshotCaptureOpen(false);
    setCameraCaptureOpen(true);
  }, [discardPendingScreenshotCapture, ensureAttachmentSlotAvailable]);

  const closeCameraCapture = useCallback(() => {
    setCameraCaptureOpen(false);
  }, []);

  const handleCapturedPhoto = useCallback(
    (file: File) => {
      setCameraCaptureOpen(false);
      void handleDropFiles([file]);
    },
    [handleDropFiles],
  );

  const openScreenshotCapture = useCallback(() => {
    if (!ensureAttachmentSlotAvailable()) {
      return;
    }
    setCameraCaptureOpen(false);
    discardPendingScreenshotCapture();
    const externalStream = getExternalScreenStreamRef.current?.() ?? null;
    if (!hasLiveVideoTrack(externalStream) && !canAttemptDirectScreenCapture()) {
      const next = createInitialDisplayCapture();
      pendingCaptureRef.current = next;
      setInitialScreenshotCapture(next);
    }
    setScreenshotCaptureOpen(true);
  }, [discardPendingScreenshotCapture, ensureAttachmentSlotAvailable]);

  const closeScreenshotCapture = useCallback(() => {
    setScreenshotCaptureOpen(false);
    discardPendingScreenshotCapture();
  }, [discardPendingScreenshotCapture]);

  const handleCapturedScreenshot = useCallback(
    (file: File) => {
      setScreenshotCaptureOpen(false);
      discardPendingScreenshotCapture();
      void handleDropFiles([file]);
    },
    [discardPendingScreenshotCapture, handleDropFiles],
  );

  const closeAllCaptureModals = useCallback(() => {
    setCameraCaptureOpen(false);
    setScreenshotCaptureOpen(false);
    discardPendingScreenshotCapture();
  }, [discardPendingScreenshotCapture]);

  useEffect(() => {
    if (sessionClosedReason) {
      setCameraCaptureOpen(false);
      setScreenshotCaptureOpen(false);
      discardPendingScreenshotCapture();
    }
  }, [discardPendingScreenshotCapture, sessionClosedReason]);

  useEffect(() => () => discardPendingScreenshotCapture(), [discardPendingScreenshotCapture]);

  return {
    anyCaptureModalOpen: cameraCaptureOpen || screenshotCaptureOpen,
    cameraCaptureOpen,
    closeAllCaptureModals,
    closeCameraCapture,
    closeScreenshotCapture,
    handleCapturedPhoto,
    handleCapturedScreenshot,
    initialScreenshotCapture,
    openCameraCapture,
    openScreenshotCapture,
    screenshotCaptureOpen,
  };
}
