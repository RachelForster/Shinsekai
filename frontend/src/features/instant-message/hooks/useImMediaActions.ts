import { useCallback, useEffect, useRef, useState } from "react";

import { transcribeImAudio } from "../../../entities/im/repository";
import type { TranslateFn } from "../../../shared/i18n";
import { canAttemptDirectScreenCapture } from "../../../shared/media/directScreenCapture";
import { hasLiveVideoTrack, revokeScreenFrame } from "../../../shared/media/screenCapture";
import { formatPlatformError } from "../../../shared/platform/errors";
import { createInitialDisplayCapture, type InitialDisplayCapture, type ToastPayload } from "../../../shared/ui";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read audio"));
    reader.readAsDataURL(blob);
  });
}

export interface UseImMediaActionsOptions {
  onTranscribedText: (text: string) => void;
  showToast: (payload: ToastPayload) => void;
  t: TranslateFn;
}

export function useImMediaActions({ onTranscribedText, showToast, t }: UseImMediaActionsOptions) {
  const [screenShareStarting, setScreenShareStarting] = useState(false);
  const [screenShareStream, setScreenShareStream] = useState<MediaStream | null>(null);
  const [screenshotOpen, setScreenshotOpen] = useState(false);
  const [initialScreenshotCapture, setInitialScreenshotCapture] = useState<InitialDisplayCapture | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [asrRecording, setAsrRecording] = useState(false);
  const [asrTranscribing, setAsrTranscribing] = useState(false);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const pendingScreenshotCaptureRef = useRef<InitialDisplayCapture | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const discardPendingScreenshotCapture = useCallback(() => {
    const previous = pendingScreenshotCaptureRef.current;
    pendingScreenshotCaptureRef.current = null;
    setInitialScreenshotCapture(null);
    if (previous && !previous.claimed) {
      void previous.promise.then(
        (frame) => revokeScreenFrame(frame),
        () => undefined,
      );
    }
  }, []);

  const openScreenshot = useCallback(() => {
    discardPendingScreenshotCapture();
    if (!hasLiveVideoTrack(screenStreamRef.current) && !canAttemptDirectScreenCapture()) {
      const next = createInitialDisplayCapture();
      pendingScreenshotCaptureRef.current = next;
      setInitialScreenshotCapture(next);
    }
    setScreenshotOpen(true);
  }, [discardPendingScreenshotCapture]);

  const closeScreenshot = useCallback(() => {
    setScreenshotOpen(false);
    discardPendingScreenshotCapture();
  }, [discardPendingScreenshotCapture]);

  const stopScreenShare = useCallback(() => {
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current = null;
    setScreenShareStream(null);
    setScreenShareStarting(false);
  }, []);

  const toggleScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      stopScreenShare();
      return;
    }
    const getDisplayMedia = navigator.mediaDevices?.getDisplayMedia?.bind(navigator.mediaDevices);
    if (!getDisplayMedia) {
      showToast({ kind: "error", title: t("im.action.screenshotUnsupported") });
      return;
    }
    setScreenShareStarting(true);
    void getDisplayMedia({ audio: false, video: true })
      .then((stream) => {
        screenStreamRef.current = stream;
        setScreenShareStream(stream);
        const [videoTrack] = stream.getVideoTracks();
        if (videoTrack) {
          videoTrack.onended = () => stopScreenShare();
        }
      })
      .catch((error) => {
        if (!(error instanceof DOMException && (error.name === "AbortError" || error.name === "NotAllowedError"))) {
          showToast({
            kind: "error",
            message: formatPlatformError(error, t),
            title: t("common.operationFailed"),
          });
        }
      })
      .finally(() => setScreenShareStarting(false));
  }, [showToast, stopScreenShare, t]);

  const stopCamera = useCallback(() => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  const startCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      setCameraActive(true);
      setCameraEnabled(true);
      return;
    }
    const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (!getUserMedia) {
      return;
    }
    setCameraStarting(true);
    void getUserMedia({ audio: false, video: { facingMode: "user" } })
      .then((stream) => {
        cameraStreamRef.current = stream;
        setCameraActive(true);
        setCameraEnabled(true);
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        setCameraActive(false);
      })
      .finally(() => setCameraStarting(false));
  }, []);

  const toggleCamera = useCallback(() => {
    const stream = cameraStreamRef.current;
    if (!stream) {
      startCamera();
      return;
    }
    const nextEnabled = !cameraEnabled;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = nextEnabled;
    });
    setCameraEnabled(nextEnabled);
  }, [cameraEnabled, startCamera]);

  const bindPreviewVideo = useCallback((node: HTMLVideoElement | null) => {
    cameraVideoRef.current = node;
    if (node && cameraStreamRef.current && node.srcObject !== cameraStreamRef.current) {
      node.srcObject = cameraStreamRef.current;
    }
  }, []);

  const stopVoiceRecordingOnly = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    recorderRef.current = null;
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
    recorderStreamRef.current = null;
    setAsrRecording(false);
  }, []);

  const toggleVoiceInput = useCallback(async () => {
    if (asrRecording && recorderRef.current) {
      const recorder = recorderRef.current;
      const stream = recorderStreamRef.current;
      recorderRef.current = null;
      recorderStreamRef.current = null;
      setAsrRecording(false);
      setAsrTranscribing(true);

      try {
        const blob = await new Promise<Blob>((resolve) => {
          recorder.onstop = () => {
            const mime = recorder.mimeType || "audio/webm";
            resolve(new Blob(recordedChunksRef.current, { type: mime }));
          };
          recorder.stop();
        });
        stream?.getTracks().forEach((track) => track.stop());
        const audioDataUrl = await blobToDataUrl(blob);
        const result = await transcribeImAudio({
          audioDataUrl,
          filename: blob.type.includes("ogg") ? "voice.ogg" : blob.type.includes("wav") ? "voice.wav" : "voice.webm",
        });
        const spokenText = String(result.text ?? "").trim();
        if (spokenText) {
          onTranscribedText(spokenText);
        }
      } catch (error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("common.operationFailed"),
        });
      } finally {
        setAsrTranscribing(false);
      }
      return;
    }

    const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (!getUserMedia || typeof MediaRecorder === "undefined") {
      showToast({ kind: "error", title: t("common.operationFailed") });
      return;
    }
    try {
      const stream = await getUserMedia({ audio: true, video: false });
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };
      recorderStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
      setAsrRecording(true);
    } catch (error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("common.operationFailed"),
      });
    }
  }, [asrRecording, onTranscribedText, showToast, t]);

  useEffect(
    () => () => {
      discardPendingScreenshotCapture();
      stopScreenShare();
      stopCamera();
      stopVoiceRecordingOnly();
    },
    [discardPendingScreenshotCapture, stopCamera, stopScreenShare, stopVoiceRecordingOnly],
  );

  return {
    asrRecording,
    asrTranscribing,
    bindPreviewVideo,
    cameraActive,
    cameraEnabled,
    cameraStarting,
    closeScreenshot,
    initialScreenshotCapture,
    openScreenshot,
    screenShareStarting,
    screenShareStream,
    screenSharing: Boolean(screenShareStream),
    screenshotOpen,
    startCamera,
    stopCamera,
    stopScreenShare,
    toggleCamera,
    toggleScreenShare,
    toggleVoiceInput,
  };
}
