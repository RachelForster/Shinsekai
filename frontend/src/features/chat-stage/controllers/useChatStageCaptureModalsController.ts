import { useCallback, useEffect, useState } from "react";

export interface UseChatStageCaptureModalsControllerOptions {
  ensureAttachmentSlotAvailable: () => boolean;
  handleDropFiles: (files: File[]) => void | Promise<void>;
  sessionClosedReason?: string | null;
}

export function useChatStageCaptureModalsController({
  ensureAttachmentSlotAvailable,
  handleDropFiles,
  sessionClosedReason,
}: UseChatStageCaptureModalsControllerOptions) {
  const [cameraCaptureOpen, setCameraCaptureOpen] = useState(false);
  const [screenshotCaptureOpen, setScreenshotCaptureOpen] = useState(false);

  const openCameraCapture = useCallback(() => {
    if (!ensureAttachmentSlotAvailable()) {
      return;
    }
    setScreenshotCaptureOpen(false);
    setCameraCaptureOpen(true);
  }, [ensureAttachmentSlotAvailable]);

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
    setScreenshotCaptureOpen(true);
  }, [ensureAttachmentSlotAvailable]);

  const closeScreenshotCapture = useCallback(() => {
    setScreenshotCaptureOpen(false);
  }, []);

  const handleCapturedScreenshot = useCallback(
    (file: File) => {
      setScreenshotCaptureOpen(false);
      void handleDropFiles([file]);
    },
    [handleDropFiles],
  );

  const closeAllCaptureModals = useCallback(() => {
    setCameraCaptureOpen(false);
    setScreenshotCaptureOpen(false);
  }, []);

  useEffect(() => {
    if (sessionClosedReason) {
      setCameraCaptureOpen(false);
      setScreenshotCaptureOpen(false);
    }
  }, [sessionClosedReason]);

  return {
    anyCaptureModalOpen: cameraCaptureOpen || screenshotCaptureOpen,
    cameraCaptureOpen,
    closeAllCaptureModals,
    closeCameraCapture,
    closeScreenshotCapture,
    handleCapturedPhoto,
    handleCapturedScreenshot,
    openCameraCapture,
    openScreenshotCapture,
    screenshotCaptureOpen,
  };
}
