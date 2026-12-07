import { useCallback, useEffect, useRef, useState } from "react";

import { ingestPerception } from "../../../entities/perception/repository";
import type { MessageKey } from "../../../shared/i18n";
import {
  encodeVideoFrameJpeg,
  MAX_UNCHANGED_FRAME_INTERVAL_MS,
  maxRegionLumaDiff,
  sampleLumaFromVideo,
} from "./frameSampling";

export type VideoCallFacingMode = "user" | "environment";

export interface UseVideoCallCaptureOptions {
  captureIntervalSec?: number;
  captureRequestSeq?: number;
  diffThreshold?: number;
  frameMaxSide?: number;
  onError?: (messageKey: MessageKey) => void;
  onFrameError?: (error: unknown) => void;
  onStarted?: () => void;
  onStopped?: () => void;
  sessionClosed?: boolean;
}

class CameraUnsupportedError extends Error {
  constructor() {
    super("getUserMedia unavailable");
  }
}

export function mapCameraErrorToMessageKey(error: unknown): MessageKey {
  if (error instanceof CameraUnsupportedError) {
    return "chat.videoCall.errorUnsupported";
  }
  const errName = error instanceof DOMException ? error.name : (error as { name?: string } | null)?.name;
  if (errName === "NotAllowedError" || errName === "PermissionDeniedError" || errName === "SecurityError") {
    return errName === "SecurityError" ? "chat.videoCall.errorUnsupported" : "chat.videoCall.errorPermissionDenied";
  }
  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return "chat.videoCall.errorNoCamera";
  }
  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return "chat.videoCall.errorCameraBusy";
  }
  return "chat.videoCall.errorCameraBusy";
}

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.onended = null;
    try {
      track.stop();
    } catch {
      // ignore track stop error
    }
  }
}

async function acquireCameraStream(facingMode: VideoCallFacingMode, preferExactFacing: boolean): Promise<MediaStream> {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") {
    throw new CameraUnsupportedError();
  }
  const attempts: MediaStreamConstraints[] = [];
  if (preferExactFacing) {
    attempts.push({
      audio: false,
      video: { facingMode: { exact: facingMode }, height: { ideal: 480 }, width: { ideal: 640 } },
    });
  }
  attempts.push({
    audio: false,
    video: { facingMode: { ideal: facingMode }, height: { ideal: 480 }, width: { ideal: 640 } },
  });
  attempts.push({ audio: false, video: true });

  let lastError: unknown;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      const errName = error instanceof DOMException ? error.name : (error as { name?: string } | null)?.name;
      if (
        errName === "NotAllowedError" ||
        errName === "PermissionDeniedError" ||
        errName === "NotReadableError" ||
        errName === "TrackStartError" ||
        errName === "SecurityError"
      ) {
        throw error;
      }
    }
  }
  throw lastError;
}

export function useVideoCallCapture({
  captureIntervalSec = 0.8,
  captureRequestSeq,
  diffThreshold = 0.035,
  frameMaxSide = 512,
  onError,
  onFrameError,
  onStarted,
  onStopped,
  sessionClosed = false,
}: UseVideoCallCaptureOptions) {
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<VideoCallFacingMode>("user");
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastFrameRef = useRef<{ luma: Uint8Array; sentAt: number } | null>(null);
  const pendingRequestRef = useRef<Promise<unknown> | null>(null);
  const frameErrorReportedRef = useRef(false);
  const timerRef = useRef<number>(0);
  const activeRef = useRef(false);
  const cameraEnabledRef = useRef(true);
  const facingModeRef = useRef<VideoCallFacingMode>("user");
  const switchingRef = useRef(false);
  const captureGenerationRef = useRef(0);
  const observedRequestSeqRef = useRef<number | undefined>(captureRequestSeq);

  const configRef = useRef({ diffThreshold, frameMaxSide });
  configRef.current = { diffThreshold, frameMaxSide };

  const callbacksRef = useRef({ onError, onFrameError, onStarted, onStopped });
  callbacksRef.current = { onError, onFrameError, onStarted, onStopped };

  const detachVideoElements = useCallback(() => {
    if (previewVideoRef.current) {
      previewVideoRef.current.pause();
      previewVideoRef.current.srcObject = null;
    }
    if (hiddenVideoRef.current) {
      hiddenVideoRef.current.pause();
      hiddenVideoRef.current.srcObject = null;
      hiddenVideoRef.current = null;
    }
  }, []);

  const attachStreamToVideoElement = useCallback((stream: MediaStream | null) => {
    const target = previewVideoRef.current ?? hiddenVideoRef.current ?? document.createElement("video");
    if (!previewVideoRef.current) {
      hiddenVideoRef.current = target;
    }
    target.muted = true;
    target.playsInline = true;
    if (target.srcObject !== stream) {
      target.srcObject = stream;
    }
    if (stream) {
      void target.play().catch(() => {});
    }
    return target;
  }, []);

  const bindPreviewVideo = useCallback((element: HTMLVideoElement | null) => {
    if (previewVideoRef.current && previewVideoRef.current !== element) {
      previewVideoRef.current.srcObject = null;
    }
    previewVideoRef.current = element;
    if (element && streamRef.current) {
      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.pause();
        hiddenVideoRef.current.srcObject = null;
        hiddenVideoRef.current = null;
      }
      element.muted = true;
      element.playsInline = true;
      if (element.srcObject !== streamRef.current) {
        element.srcObject = streamRef.current;
      }
      void element.play().catch(() => {});
    }
  }, []);

  const teardownLocalMedia = useCallback(
    (notifyBackend: boolean, emitCallback: boolean) => {
      const wasActive = activeRef.current;
      activeRef.current = false;
      captureGenerationRef.current += 1;
      lastFrameRef.current = null;
      frameErrorReportedRef.current = false;
      switchingRef.current = false;
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = 0;
      }
      const stream = streamRef.current;
      streamRef.current = null;
      stopMediaStream(stream);
      detachVideoElements();
      setPreviewStream(null);
      setActive(false);
      setStarting(false);
      setSwitchingCamera(false);
      setCallStartedAt(null);
      cameraEnabledRef.current = true;
      setCameraEnabled(true);
      if (wasActive && notifyBackend) {
        const pending = pendingRequestRef.current;
        const stopRequest = Promise.resolve(pending)
          .catch(() => {})
          .then(() => ingestPerception({ source: "video_call", videoCallActive: false }))
          .catch(() => {});
        pendingRequestRef.current = stopRequest;
        void stopRequest.then(() => {
          if (pendingRequestRef.current === stopRequest) {
            pendingRequestRef.current = null;
          }
        });
      }
      if (wasActive && emitCallback) {
        callbacksRef.current.onStopped?.();
      }
    },
    [detachVideoElements],
  );

  const captureOnce = useCallback(async (force = false) => {
    if (!activeRef.current || !cameraEnabledRef.current || pendingRequestRef.current || switchingRef.current) {
      return;
    }
    const video = previewVideoRef.current ?? hiddenVideoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }

    const sampled = sampleLumaFromVideo(video, diffCanvasRef);
    if (!sampled || sampled.isBlack) {
      return;
    }
    const now = performance.now();
    const lastFrame = lastFrameRef.current;
    const { diffThreshold: rawDiffThreshold, frameMaxSide: maxSide } = configRef.current;
    const threshold = Math.max(0, Math.min(0.5, Number(rawDiffThreshold) || 0));
    const change = lastFrame ? maxRegionLumaDiff(lastFrame.luma, sampled.luma) : 1;
    if (!force && lastFrame && now - lastFrame.sentAt < MAX_UNCHANGED_FRAME_INTERVAL_MS && change < threshold) {
      return;
    }

    const encoded = encodeVideoFrameJpeg(video, uploadCanvasRef, maxSide);
    if (!encoded) {
      return;
    }
    const capturedStream = streamRef.current;
    const upload = ingestPerception({
      capturedAtMs: Date.now(),
      height: encoded.height,
      imageBase64: encoded.imageBase64,
      mimeType: "image/jpeg",
      source: "video_call",
      videoCallActive: true,
      width: encoded.width,
    });
    pendingRequestRef.current = upload;
    try {
      const result = await upload;
      if (!result.accepted) {
        throw new Error(result.reason);
      }
      if (streamRef.current === capturedStream && activeRef.current) {
        lastFrameRef.current = { luma: sampled.luma, sentAt: performance.now() };
        frameErrorReportedRef.current = false;
      }
    } catch (error) {
      if (streamRef.current === capturedStream && activeRef.current && !frameErrorReportedRef.current) {
        frameErrorReportedRef.current = true;
        callbacksRef.current.onFrameError?.(error);
      }
    } finally {
      if (pendingRequestRef.current === upload) {
        pendingRequestRef.current = null;
      }
    }
  }, []);

  const stopCall = useCallback(() => {
    teardownLocalMedia(true, true);
  }, [teardownLocalMedia]);

  const startCall = useCallback(async () => {
    if (activeRef.current || starting || sessionClosed) {
      return;
    }
    const generation = ++captureGenerationRef.current;
    setStarting(true);
    facingModeRef.current = "user";
    setFacingMode("user");
    cameraEnabledRef.current = true;
    setCameraEnabled(true);
    try {
      const stream = await acquireCameraStream("user", false);
      const videoTrack = stream.getVideoTracks()[0];
      if (generation !== captureGenerationRef.current || !videoTrack || videoTrack.readyState === "ended") {
        stopMediaStream(stream);
        if (generation !== captureGenerationRef.current) {
          return;
        }
        throw new Error("No live video track returned from camera");
      }

      streamRef.current = stream;
      activeRef.current = true;
      setPreviewStream(stream);
      setActive(true);
      setStarting(false);
      setCallStartedAt(Date.now());
      attachStreamToVideoElement(stream);

      videoTrack.onended = () => {
        if (!switchingRef.current) {
          teardownLocalMedia(true, true);
        }
      };

      callbacksRef.current.onStarted?.();
      void ingestPerception({ capturedAtMs: Date.now(), source: "video_call", videoCallActive: true }).catch(() => {});
      void captureOnce(true);
    } catch (error) {
      if (generation !== captureGenerationRef.current) {
        return;
      }
      teardownLocalMedia(false, false);
      callbacksRef.current.onError?.(mapCameraErrorToMessageKey(error));
    }
  }, [attachStreamToVideoElement, captureOnce, sessionClosed, starting, teardownLocalMedia]);

  const toggleCamera = useCallback(() => {
    const stream = streamRef.current;
    if (!activeRef.current || !stream) {
      return;
    }
    const nextEnabled = !cameraEnabledRef.current;
    cameraEnabledRef.current = nextEnabled;
    for (const track of stream.getVideoTracks()) {
      track.enabled = nextEnabled;
    }
    setCameraEnabled(nextEnabled);
    if (nextEnabled) {
      lastFrameRef.current = null;
      void captureOnce(true);
    }
  }, [captureOnce]);

  const flipCamera = useCallback(async () => {
    if (!activeRef.current || switchingRef.current) {
      return;
    }
    const generation = captureGenerationRef.current;
    const prevFacing = facingModeRef.current;
    const nextFacing: VideoCallFacingMode = prevFacing === "user" ? "environment" : "user";
    let shouldCaptureAfterSwitch = false;
    switchingRef.current = true;
    setSwitchingCamera(true);
    const oldStream = streamRef.current;
    streamRef.current = null;
    // Stop active tracks before opening the flipped camera to prevent Android WebView NotReadableError.
    stopMediaStream(oldStream);
    detachVideoElements();
    setPreviewStream(null);
    try {
      const nextStream = await acquireCameraStream(nextFacing, true);
      const track = nextStream.getVideoTracks()[0];
      if (generation !== captureGenerationRef.current || !track || track.readyState === "ended") {
        stopMediaStream(nextStream);
        return;
      }
      track.enabled = cameraEnabledRef.current;
      streamRef.current = nextStream;
      facingModeRef.current = nextFacing;
      setFacingMode(nextFacing);
      setPreviewStream(nextStream);
      attachStreamToVideoElement(nextStream);
      track.onended = () => {
        if (!switchingRef.current) {
          teardownLocalMedia(true, true);
        }
      };
      lastFrameRef.current = null;
      shouldCaptureAfterSwitch = true;
    } catch (error) {
      if (generation !== captureGenerationRef.current) {
        return;
      }
      callbacksRef.current.onError?.(mapCameraErrorToMessageKey(error));
      try {
        const restored = await acquireCameraStream(prevFacing, false);
        if (generation === captureGenerationRef.current) {
          const restoredTrack = restored.getVideoTracks()[0];
          if (restoredTrack) {
            restoredTrack.enabled = cameraEnabledRef.current;
          }
          streamRef.current = restored;
          setPreviewStream(restored);
          attachStreamToVideoElement(restored);
        } else {
          stopMediaStream(restored);
        }
      } catch {
        teardownLocalMedia(true, true);
      }
    } finally {
      if (generation === captureGenerationRef.current) {
        switchingRef.current = false;
        setSwitchingCamera(false);
      }
    }
    if (shouldCaptureAfterSwitch && generation === captureGenerationRef.current) {
      void captureOnce(true);
    }
  }, [attachStreamToVideoElement, captureOnce, detachVideoElements, teardownLocalMedia]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const intervalMs = Math.max(200, Math.min(5_000, Math.round((Number(captureIntervalSec) || 0.8) * 1000)));
    const id = window.setInterval(() => {
      void captureOnce(false);
    }, intervalMs);
    timerRef.current = id;
    return () => {
      window.clearInterval(id);
      if (timerRef.current === id) {
        timerRef.current = 0;
      }
    };
  }, [active, captureIntervalSec, captureOnce]);

  useEffect(() => {
    if (active && captureRequestSeq != null && captureRequestSeq !== observedRequestSeqRef.current) {
      observedRequestSeqRef.current = captureRequestSeq;
      void captureOnce(true);
    } else {
      observedRequestSeqRef.current = captureRequestSeq;
    }
  }, [active, captureOnce, captureRequestSeq]);

  useEffect(() => {
    if (sessionClosed) {
      teardownLocalMedia(false, false);
    }
  }, [sessionClosed, teardownLocalMedia]);

  useEffect(
    () => () => {
      teardownLocalMedia(true, false);
    },
    [teardownLocalMedia],
  );

  return {
    active,
    bindPreviewVideo,
    callStartedAt,
    cameraEnabled,
    facingMode,
    flipCamera,
    previewStream,
    startCall,
    starting,
    stopCall,
    switchingCamera,
    toggleCamera,
  };
}
