import { useCallback, useEffect, useRef, useState } from "react";

import type { MessageKey } from "../../../shared/i18n";
import {
  acquireCameraStream,
  captureVideoFrameToFile,
  createCameraPreviewUrl,
  mapCameraErrorToMessageKey,
  resolveTrackFacingMode,
  revokeCameraPreviewUrl,
  stopMediaStream,
  type CameraFacingMode,
} from "./cameraMedia";

export type CameraPhotoCapturePhase = "idle" | "starting" | "live" | "preview" | "error";

export interface CapturedCameraPhoto {
  file: File;
  previewUrl: string;
}

export interface UseCameraPhotoCaptureOptions {
  externalActive?: boolean;
  externalCameraEnabled?: boolean;
  externalFacingMode?: CameraFacingMode;
  externalStream?: MediaStream | null;
  externalSwitchingCamera?: boolean;
  initialFacingMode: CameraFacingMode;
  onEnableExternalCamera?: () => void | Promise<void>;
  onFlipExternalCamera?: () => void | Promise<void>;
  open: boolean;
}

const CAPTURE_IDEAL_WIDTH = 1280;
const CAPTURE_IDEAL_HEIGHT = 720;

export function useCameraPhotoCapture({
  externalActive,
  externalCameraEnabled = true,
  externalFacingMode,
  externalStream = null,
  externalSwitchingCamera = false,
  initialFacingMode,
  onEnableExternalCamera,
  onFlipExternalCamera,
  open,
}: UseCameraPhotoCaptureOptions) {
  const usingExternalCamera = externalActive ?? Boolean(externalStream);
  const [phase, setPhase] = useState<CameraPhotoCapturePhase>("idle");
  const [facingMode, setFacingMode] = useState<CameraFacingMode>(initialFacingMode);
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [captureErrorKey, setCaptureErrorKey] = useState<MessageKey | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<CapturedCameraPhoto | null>(null);

  const ownedStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const requestGenRef = useRef(0);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const facingModeRef = useRef(facingMode);
  facingModeRef.current = facingMode;
  const switchingRef = useRef(false);
  const capturingRef = useRef(false);
  const capturedPhotoRef = useRef<CapturedCameraPhoto | null>(capturedPhoto);
  capturedPhotoRef.current = capturedPhoto;
  const usingExternalRef = useRef(usingExternalCamera);
  usingExternalRef.current = usingExternalCamera;
  const externalStreamRef = useRef<MediaStream | null>(externalStream);
  externalStreamRef.current = externalStream;
  const externalCameraEnabledRef = useRef(externalCameraEnabled);
  externalCameraEnabledRef.current = externalCameraEnabled;
  const initialFacingRef = useRef(initialFacingMode);
  initialFacingRef.current = initialFacingMode;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const detachVideoElement = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    try {
      video.pause();
    } catch {
      // ignore pause error
    }
    video.srcObject = null;
  }, []);

  const attachStreamToVideo = useCallback((element: HTMLVideoElement | null, stream: MediaStream | null) => {
    if (!element) {
      return;
    }
    element.muted = true;
    element.playsInline = true;
    if (element.srcObject !== stream) {
      element.srcObject = stream;
    }
    if (!stream) {
      return;
    }
    if (element.readyState >= 2 && element.videoWidth > 0) {
      setVideoReady(true);
    } else {
      setVideoReady(false);
    }
    void element.play().catch(() => {});
  }, []);

  const bindVideoRef = useCallback(
    (element: HTMLVideoElement | null) => {
      if (videoRef.current && videoRef.current !== element) {
        videoRef.current.srcObject = null;
      }
      videoRef.current = element;
      const activeStream = usingExternalRef.current ? externalStreamRef.current : ownedStreamRef.current;
      if (element && activeStream && (!usingExternalRef.current || externalCameraEnabledRef.current)) {
        attachStreamToVideo(element, activeStream);
      }
    },
    [attachStreamToVideo],
  );

  const markVideoReady = useCallback(() => {
    const video = videoRef.current;
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      setVideoReady(true);
    }
  }, []);

  const clearCapturedPhoto = useCallback(() => {
    if (capturedPhotoRef.current) {
      revokeCameraPreviewUrl(capturedPhotoRef.current.previewUrl);
      capturedPhotoRef.current = null;
    }
    setCapturedPhoto(null);
  }, []);

  const releaseOwnedResources = useCallback(() => {
    requestGenRef.current += 1;
    switchingRef.current = false;
    capturingRef.current = false;
    clearCapturedPhoto();
    detachVideoElement();
    if (ownedStreamRef.current) {
      stopMediaStream(ownedStreamRef.current);
      ownedStreamRef.current = null;
    }
  }, [clearCapturedPhoto, detachVideoElement]);

  const armOwnedTrackEnded = useCallback(
    (track: MediaStreamTrack, generation: number) => {
      track.onended = () => {
        if (requestGenRef.current !== generation || switchingRef.current || !mountedRef.current || !openRef.current) {
          return;
        }
        stopMediaStream(ownedStreamRef.current);
        ownedStreamRef.current = null;
        detachVideoElement();
        setVideoReady(false);
        if (phaseRef.current !== "preview") {
          setErrorKey("chat.videoCall.errorCameraBusy");
          setPhase("error");
        }
      };
    },
    [detachVideoElement],
  );

  const startOwnedStream = useCallback(
    async (targetFacing: CameraFacingMode) => {
      const generation = ++requestGenRef.current;
      if (ownedStreamRef.current) {
        stopMediaStream(ownedStreamRef.current);
        ownedStreamRef.current = null;
      }
      detachVideoElement();
      setPhase("starting");
      setErrorKey(null);
      setCaptureErrorKey(null);
      setVideoReady(false);
      setFacingMode(targetFacing);
      facingModeRef.current = targetFacing;

      try {
        const stream = await acquireCameraStream(targetFacing, false, {
          idealHeight: CAPTURE_IDEAL_HEIGHT,
          idealWidth: CAPTURE_IDEAL_WIDTH,
        });
        if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
          stopMediaStream(stream);
          return;
        }
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState === "ended") {
          stopMediaStream(stream);
          throw new DOMException("Video track ended", "NotReadableError");
        }
        ownedStreamRef.current = stream;
        const resolvedFacing = resolveTrackFacingMode(stream, targetFacing);
        setFacingMode(resolvedFacing);
        facingModeRef.current = resolvedFacing;
        armOwnedTrackEnded(track, generation);
        attachStreamToVideo(videoRef.current, stream);
        setPhase("live");
      } catch (error) {
        if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
          return;
        }
        setErrorKey(mapCameraErrorToMessageKey(error));
        setPhase("error");
      }
    },
    [armOwnedTrackEnded, attachStreamToVideo, detachVideoElement],
  );

  useEffect(() => {
    if (!open) {
      releaseOwnedResources();
      setPhase("idle");
      setSwitchingCamera(false);
      setVideoReady(false);
      setCapturing(false);
      setErrorKey(null);
      setCaptureErrorKey(null);
      setFacingMode(initialFacingRef.current);
      return;
    }

    if (usingExternalCamera) {
      requestGenRef.current += 1;
      if (ownedStreamRef.current) {
        stopMediaStream(ownedStreamRef.current);
        ownedStreamRef.current = null;
      }
      const nextFacing = externalFacingMode ?? initialFacingRef.current;
      setFacingMode(nextFacing);
      facingModeRef.current = nextFacing;
      setSwitchingCamera(false);

      if (!externalCameraEnabled) {
        detachVideoElement();
        setVideoReady(false);
        if (phaseRef.current !== "preview") {
          setErrorKey("chat.videoCall.cameraOffHint");
          setPhase("error");
        }
        return;
      }

      if (!externalStream) {
        detachVideoElement();
        setVideoReady(false);
        if (phaseRef.current !== "preview") {
          setErrorKey(null);
          setPhase(externalSwitchingCamera ? "live" : "starting");
        }
        return;
      }

      setErrorKey(null);
      attachStreamToVideo(videoRef.current, externalStream);
      if (phaseRef.current !== "preview") {
        setPhase("live");
      }
      return;
    }

    if (!ownedStreamRef.current && phaseRef.current !== "preview" && phaseRef.current !== "error") {
      void startOwnedStream(initialFacingRef.current);
    }
  }, [
    attachStreamToVideo,
    detachVideoElement,
    externalCameraEnabled,
    externalFacingMode,
    externalStream,
    externalSwitchingCamera,
    open,
    releaseOwnedResources,
    startOwnedStream,
    usingExternalCamera,
  ]);

  useEffect(() => () => releaseOwnedResources(), [releaseOwnedResources]);

  const flipCamera = useCallback(async () => {
    if (!openRef.current || phaseRef.current !== "live") {
      return;
    }
    if (usingExternalRef.current) {
      await onFlipExternalCamera?.();
      return;
    }
    if (switchingRef.current) {
      return;
    }
    const generation = ++requestGenRef.current;
    const prevFacing = facingModeRef.current;
    const nextFacing: CameraFacingMode = prevFacing === "user" ? "environment" : "user";

    switchingRef.current = true;
    setSwitchingCamera(true);
    setCaptureErrorKey(null);
    setVideoReady(false);

    const oldStream = ownedStreamRef.current;
    ownedStreamRef.current = null;
    // Stop active tracks before opening the flipped camera to prevent Android WebView NotReadableError.
    stopMediaStream(oldStream);
    detachVideoElement();

    try {
      const nextStream = await acquireCameraStream(nextFacing, true, {
        idealHeight: CAPTURE_IDEAL_HEIGHT,
        idealWidth: CAPTURE_IDEAL_WIDTH,
      });
      if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
        stopMediaStream(nextStream);
        return;
      }
      const track = nextStream.getVideoTracks()[0];
      if (!track || track.readyState === "ended") {
        stopMediaStream(nextStream);
        throw new DOMException("Video track ended", "NotReadableError");
      }
      ownedStreamRef.current = nextStream;
      const resolvedFacing = resolveTrackFacingMode(nextStream, nextFacing);
      setFacingMode(resolvedFacing);
      facingModeRef.current = resolvedFacing;
      armOwnedTrackEnded(track, generation);
      attachStreamToVideo(videoRef.current, nextStream);
      setPhase("live");
    } catch (error) {
      if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
        return;
      }
      try {
        const restored = await acquireCameraStream(prevFacing, false, {
          idealHeight: CAPTURE_IDEAL_HEIGHT,
          idealWidth: CAPTURE_IDEAL_WIDTH,
        });
        if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
          stopMediaStream(restored);
          return;
        }
        const restoredTrack = restored.getVideoTracks()[0];
        if (restoredTrack && restoredTrack.readyState !== "ended") {
          ownedStreamRef.current = restored;
          const resolvedPrev = resolveTrackFacingMode(restored, prevFacing);
          setFacingMode(resolvedPrev);
          facingModeRef.current = resolvedPrev;
          armOwnedTrackEnded(restoredTrack, generation);
          attachStreamToVideo(videoRef.current, restored);
          setCaptureErrorKey(mapCameraErrorToMessageKey(error));
          setPhase("live");
        } else {
          stopMediaStream(restored);
          setErrorKey(mapCameraErrorToMessageKey(error));
          setPhase("error");
        }
      } catch {
        if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
          return;
        }
        setErrorKey(mapCameraErrorToMessageKey(error));
        setPhase("error");
      }
    } finally {
      if (requestGenRef.current === generation && mountedRef.current) {
        switchingRef.current = false;
        setSwitchingCamera(false);
      }
    }
  }, [armOwnedTrackEnded, attachStreamToVideo, detachVideoElement, onFlipExternalCamera]);

  const takePhoto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || phaseRef.current !== "live" || capturingRef.current || switchingRef.current) {
      return;
    }
    const generation = requestGenRef.current;
    capturingRef.current = true;
    setCapturing(true);
    setCaptureErrorKey(null);
    try {
      const file = await captureVideoFrameToFile(video);
      if (requestGenRef.current !== generation || !mountedRef.current || !openRef.current) {
        return;
      }
      const previewUrl = createCameraPreviewUrl(file);
      revokeCameraPreviewUrl(capturedPhotoRef.current?.previewUrl);
      const nextPhoto = { file, previewUrl };
      capturedPhotoRef.current = nextPhoto;
      setCapturedPhoto(nextPhoto);
      setPhase("preview");
    } catch {
      if (mountedRef.current && openRef.current && requestGenRef.current === generation) {
        setCaptureErrorKey("chat.camera.captureFailed");
      }
    } finally {
      if (mountedRef.current) {
        capturingRef.current = false;
        setCapturing(false);
      }
    }
  }, []);

  const retake = useCallback(() => {
    clearCapturedPhoto();
    setCaptureErrorKey(null);
    if (usingExternalRef.current) {
      if (!externalCameraEnabledRef.current) {
        detachVideoElement();
        setVideoReady(false);
        setErrorKey("chat.videoCall.cameraOffHint");
        setPhase("error");
        return;
      }
      attachStreamToVideo(videoRef.current, externalStreamRef.current);
      setPhase(externalStreamRef.current ? "live" : "starting");
      return;
    }
    const stream = ownedStreamRef.current;
    const track = stream?.getVideoTracks()[0];
    if (!stream || !track || track.readyState === "ended") {
      void startOwnedStream(facingModeRef.current);
      return;
    }
    attachStreamToVideo(videoRef.current, stream);
    setPhase("live");
  }, [attachStreamToVideo, clearCapturedPhoto, detachVideoElement, startOwnedStream]);

  const retry = useCallback(() => {
    setCaptureErrorKey(null);
    if (usingExternalRef.current) {
      if (!externalCameraEnabledRef.current) {
        if (onEnableExternalCamera) {
          setErrorKey(null);
          setPhase("starting");
          void Promise.resolve(onEnableExternalCamera()).catch(() => {
            if (
              mountedRef.current &&
              openRef.current &&
              usingExternalRef.current &&
              !externalCameraEnabledRef.current
            ) {
              setErrorKey("chat.videoCall.cameraOffHint");
              setPhase("error");
            }
          });
          return;
        }
        setErrorKey("chat.videoCall.cameraOffHint");
        setPhase("error");
        return;
      }
      setErrorKey(null);
      attachStreamToVideo(videoRef.current, externalStreamRef.current);
      setPhase(externalStreamRef.current ? "live" : "starting");
      return;
    }
    void startOwnedStream(facingModeRef.current);
  }, [attachStreamToVideo, onEnableExternalCamera, startOwnedStream]);

  const canRetry = !(usingExternalCamera && !externalCameraEnabled) || Boolean(onEnableExternalCamera);

  return {
    bindVideoRef,
    canRetry,
    capturedPhoto,
    captureErrorKey,
    capturing,
    errorKey,
    facingMode: usingExternalCamera ? (externalFacingMode ?? facingMode) : facingMode,
    flipCamera,
    markVideoReady,
    phase,
    retake,
    retry,
    switchingCamera: usingExternalCamera ? Boolean(externalSwitchingCamera) : switchingCamera,
    takePhoto,
    videoReady,
  };
}
