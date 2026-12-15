import { useCallback, useEffect, useRef, useState } from "react";

import { ingestPerception } from "../../../entities/perception/repository";
import { PERCEPTION_DEFAULTS } from "../../../shared/config/perceptionDefaults";
import type {
  ScreenOcrScope,
  ScreenPlaybackAudioSettings,
  ScreenPlaybackAudioState,
} from "../../../shared/platform/types";
import {
  BLACK_FRAME_NOTICE_MS,
  encodeVideoFrameJpeg,
  MAX_UNCHANGED_FRAME_INTERVAL_MS,
  maxRegionLumaDiff,
  OCR_FRAME_MAX_SIDE,
  sampleLumaFromVideo,
} from "./frameSampling";
import { createScreenPlaybackDetector, measureAudioLevel } from "./screenPlaybackAudio";
import { describeShareSurface, type ScreenShareDescription } from "./shareSurface";

export interface UseScreenShareCaptureOptions {
  captureRequestSeq?: number;
  captureIntervalSec?: number;
  diffThreshold?: number;
  frameMaxSide?: number;
  ocrIntervalSec?: number;
  ocrEnabled?: boolean;
  proactiveEnabled?: boolean;
  playbackAudioSettings?: ScreenPlaybackAudioSettings;
  characterAudioPlaying?: boolean;
  onBlackScreen?: () => void;
  onError?: (error: unknown, unsupported?: boolean) => void;
  onFrameError?: (error: unknown) => void;
  onStarted?: () => void;
  onStopped?: () => void;
  sessionClosed?: boolean;
}

export function useScreenShareCapture({
  captureRequestSeq,
  captureIntervalSec = PERCEPTION_DEFAULTS.captureIntervalSec,
  diffThreshold = PERCEPTION_DEFAULTS.diffThreshold,
  frameMaxSide = PERCEPTION_DEFAULTS.frameMaxSide,
  ocrEnabled = false,
  ocrIntervalSec = PERCEPTION_DEFAULTS.ocrIntervalSec,
  proactiveEnabled = true,
  playbackAudioSettings,
  characterAudioPlaying = false,
  onBlackScreen,
  onError,
  onFrameError,
  onStarted,
  onStopped,
  sessionClosed = false,
}: UseScreenShareCaptureOptions) {
  const [sharing, setSharing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [ocrScope, setOcrScope] = useState<ScreenOcrScope>({ mode: "bottom" });
  const [playbackAudio, setPlaybackAudio] = useState<ScreenPlaybackAudioState>("unavailable");
  const [capturePaused, setCapturePausedState] = useState(false);
  const pausedRef = useRef(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastFrameRef = useRef<{ luma: Uint8Array; sentAt: number } | null>(null);
  const lastMotionAtRef = useRef(0);
  const characterAudioPlayingRef = useRef(characterAudioPlaying);
  characterAudioPlayingRef.current = characterAudioPlaying;
  const playbackAudioSettingsRef = useRef(playbackAudioSettings);
  playbackAudioSettingsRef.current = playbackAudioSettings;
  const blackFrameRef = useRef<{ since: number; reported: boolean } | null>(null);
  const pendingRequestRef = useRef<Promise<unknown> | null>(null);
  const frameErrorReportedRef = useRef(false);
  const timerRef = useRef<number>(0);
  const activeRef = useRef(false);
  const captureGenerationRef = useRef(0);
  const observedRequestSeqRef = useRef<number | undefined>(captureRequestSeq);
  const shareDescriptionRef = useRef<ScreenShareDescription>({ shareSurface: "unknown" });

  const configRef = useRef({ diffThreshold, frameMaxSide, ocrEnabled, ocrScope });
  configRef.current = { diffThreshold, frameMaxSide, ocrEnabled, ocrScope };

  const callbacksRef = useRef({ onBlackScreen, onError, onFrameError, onStarted, onStopped });
  callbacksRef.current = { onBlackScreen, onError, onFrameError, onStarted, onStopped };

  const teardownLocalMedia = useCallback((notifyBackend: boolean, emitCallback: boolean) => {
    const wasActive = activeRef.current;
    activeRef.current = false;
    pausedRef.current = false;
    setCapturePausedState(false);
    captureGenerationRef.current += 1;
    lastFrameRef.current = null;
    blackFrameRef.current = null;
    frameErrorReportedRef.current = false;
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = 0;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.onended = null;
        try {
          track.stop();
        } catch {
          // ignore track stop error
        }
      }
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
    setSharing(false);
    setStarting(false);
    setPlaybackAudio("unavailable");
    if (wasActive && notifyBackend) {
      const pending = pendingRequestRef.current;
      const stopRequest = Promise.resolve(pending)
        .catch(() => {})
        .then(() => ingestPerception({ screenShareActive: false, source: "screen_share" }))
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
  }, []);

  const captureOnce = useCallback(async (force = false, ocrOnly = false, forUserQuery = false) => {
    if (!activeRef.current || pausedRef.current || pendingRequestRef.current) {
      return;
    }
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }

    const capturedAtMs = Date.now();
    const lastFrame = lastFrameRef.current;
    const { diffThreshold: rawDiffThreshold, frameMaxSide: maxSide, ocrEnabled: captureForOcr } = configRef.current;
    let currentLuma: Uint8Array | null = null;
    let frameDiff: number | undefined;
    if (ocrOnly) {
      if (!captureForOcr) {
        return;
      }
    } else {
      const sampled = sampleLumaFromVideo(video, diffCanvasRef);
      if (!sampled) {
        return;
      }
      currentLuma = sampled.luma;
      const now = performance.now();
      if (sampled.isBlack) {
        const blackFrame = blackFrameRef.current ?? { since: now, reported: false };
        blackFrameRef.current = blackFrame;
        if (!blackFrame.reported && now - blackFrame.since >= BLACK_FRAME_NOTICE_MS) {
          blackFrame.reported = true;
          callbacksRef.current.onBlackScreen?.();
        }
        return;
      }
      blackFrameRef.current = null;
      const threshold = Math.max(0, Math.min(0.5, Number(rawDiffThreshold) || 0));
      const change = lastFrame ? maxRegionLumaDiff(lastFrame.luma, currentLuma) : 1;
      frameDiff = Number.isFinite(change) ? Math.max(0, Math.min(1, change)) : undefined;
      if (change >= Math.max(0.015, threshold)) lastMotionAtRef.current = now;
      if (!force && lastFrame && now - lastFrame.sentAt < MAX_UNCHANGED_FRAME_INTERVAL_MS && change < threshold) {
        return;
      }
    }
    const encoded = encodeVideoFrameJpeg(video, uploadCanvasRef, captureForOcr ? OCR_FRAME_MAX_SIDE : maxSide);
    if (!encoded) {
      return;
    }

    const upload = ingestPerception({
      capturedAtMs,
      ...(forUserQuery ? { forUserQuery: true } : {}),
      ...(frameDiff !== undefined ? { frameDiff } : {}),
      height: encoded.height,
      imageBase64: encoded.imageBase64,
      mimeType: "image/jpeg",
      ...(ocrOnly ? { ocrOnly: true } : {}),
      ...(captureForOcr ? { ocrScope: configRef.current.ocrScope } : {}),
      ...shareDescriptionRef.current,
      screenShareActive: true,
      source: "screen_share",
      width: encoded.width,
    });
    pendingRequestRef.current = upload;
    try {
      const result = await upload;
      if (!result.accepted) {
        throw new Error(result.reason);
      }
      if (videoRef.current === video) {
        if (currentLuma) {
          lastFrameRef.current = { luma: currentLuma, sentAt: performance.now() };
        }
        frameErrorReportedRef.current = false;
        if (!lastFrame && currentLuma) {
          callbacksRef.current.onStarted?.();
        }
      }
    } catch (error) {
      if (videoRef.current === video && !frameErrorReportedRef.current) {
        frameErrorReportedRef.current = true;
        callbacksRef.current.onFrameError?.(error);
      }
    } finally {
      if (pendingRequestRef.current === upload) {
        pendingRequestRef.current = null;
      }
    }
  }, []);

  const changeOcrScope = useCallback(
    (scope: ScreenOcrScope) => {
      configRef.current.ocrScope = scope;
      setOcrScope(scope);
      const generation = captureGenerationRef.current;
      void Promise.resolve(pendingRequestRef.current)
        .catch(() => {})
        .then(() => {
          if (generation === captureGenerationRef.current && configRef.current.ocrScope === scope) {
            void captureOnce(false, true);
          }
        });
    },
    [captureOnce],
  );

  /** Pause: the tracks go dark and silent, nothing is sent, and the backend drops what it queued. */
  const setCapturePaused = useCallback((paused: boolean) => {
    const stream = streamRef.current;
    if (!activeRef.current || !stream || pausedRef.current === paused) return;
    pausedRef.current = paused;
    setCapturePausedState(paused);
    lastFrameRef.current = null;
    blackFrameRef.current = null;
    for (const track of stream.getTracks()) {
      track.enabled = !paused;
    }
    const generation = captureGenerationRef.current;
    const request = Promise.resolve(pendingRequestRef.current)
      .catch(() => {})
      .then(() =>
        generation === captureGenerationRef.current
          ? ingestPerception({
              capturePaused: paused,
              ...shareDescriptionRef.current,
              screenShareActive: true,
              source: "screen_share",
            })
          : undefined,
      );
    pendingRequestRef.current = request;
    void request
      .catch(() => {})
      .finally(() => {
        if (pendingRequestRef.current === request) pendingRequestRef.current = null;
      });
  }, []);

  const stopSharing = useCallback(() => {
    teardownLocalMedia(true, true);
  }, [teardownLocalMedia]);

  const startSharing = useCallback(async () => {
    if (activeRef.current || starting || sessionClosed) {
      return;
    }
    if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getDisplayMedia !== "function") {
      callbacksRef.current.onError?.(new Error("getDisplayMedia unavailable"), true);
      return;
    }
    const generation = ++captureGenerationRef.current;
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: proactiveEnabled,
        video: {
          frameRate: { ideal: 5, max: 5 },
        },
      });
      const videoTrack = stream.getVideoTracks()[0];
      if (generation !== captureGenerationRef.current || !videoTrack || videoTrack.readyState === "ended") {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        if (generation !== captureGenerationRef.current) {
          return;
        }
        throw new Error("No live video track returned from screen share");
      }

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;

      streamRef.current = stream;
      videoRef.current = video;
      shareDescriptionRef.current = describeShareSurface(videoTrack);
      lastMotionAtRef.current = performance.now();
      if (configRef.current.ocrScope.mode === "region") {
        const bottomScope: ScreenOcrScope = { mode: "bottom" };
        configRef.current.ocrScope = bottomScope;
        setOcrScope(bottomScope);
      }
      activeRef.current = true;
      setSharing(true);
      setStarting(false);

      videoTrack.onended = () => {
        teardownLocalMedia(true, true);
      };

      await video.play();
      if (videoRef.current === video) {
        void captureOnce();
      }
    } catch (error) {
      if (generation !== captureGenerationRef.current) {
        return;
      }
      teardownLocalMedia(true, false);
      const errName = error instanceof DOMException ? error.name : (error as { name?: string } | null)?.name;
      if (errName !== "AbortError") {
        callbacksRef.current.onError?.(error, false);
      }
    }
  }, [captureOnce, proactiveEnabled, sessionClosed, starting, teardownLocalMedia]);

  const toggleSharing = useCallback(() => {
    if (activeRef.current) {
      stopSharing();
    } else {
      void startSharing();
    }
  }, [startSharing, stopSharing]);

  useEffect(() => {
    if (!sharing) {
      return;
    }
    const intervalMs = Math.max(200, Math.min(5_000, Math.round((Number(captureIntervalSec) || 0.5) * 1000)));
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
  }, [captureIntervalSec, captureOnce, sharing]);

  useEffect(() => {
    if (!sharing || !ocrEnabled) {
      return;
    }
    const intervalMs = Math.max(500, Math.min(10_000, Math.round((Number(ocrIntervalSec) || 1) * 1000)));
    const id = window.setInterval(() => void captureOnce(false, true), intervalMs);
    return () => window.clearInterval(id);
  }, [captureOnce, ocrEnabled, ocrIntervalSec, sharing]);

  useEffect(() => {
    const stream = streamRef.current;
    const track = stream?.getAudioTracks()[0];
    if (!sharing || !proactiveEnabled || !stream || !track || typeof AudioContext === "undefined") return;

    let audio: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode;
    let analyser: AnalyserNode;
    try {
      audio = new AudioContext();
      source = audio.createMediaStreamSource(stream);
      analyser = audio.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
    } catch {
      void audio?.close().catch(() => {});
      return;
    }
    const audioContext = audio;
    const resumeAudio = () => {
      if (audioContext.state === "suspended") void audioContext.resume().catch(() => {});
    };
    resumeAudio();
    window.addEventListener("pointerdown", resumeAudio);

    const samples = new Float32Array(analyser.fftSize);
    const detectPlayback = createScreenPlaybackDetector();
    let sentState: ScreenPlaybackAudioState | undefined;
    let shownState: ScreenPlaybackAudioState = "unavailable";
    let sentAt = 0;
    const timer = window.setInterval(() => {
      if (!activeRef.current || pausedRef.current || streamRef.current !== stream) return;
      const now = performance.now();
      const settings = playbackAudioSettingsRef.current;
      const available = settings && audioContext.state === "running" && track.readyState === "live" && !track.muted;
      const level = available && !characterAudioPlayingRef.current ? measureAudioLevel(analyser, samples) : null;
      const state = detectPlayback(level, now, lastMotionAtRef.current, settings);
      const status = available ? (state === "unavailable" ? "playing" : state) : "unavailable";
      if (shownState !== status) {
        shownState = status;
        setPlaybackAudio(status);
      }
      if (pendingRequestRef.current || (state === sentState && now - sentAt < 800)) return;

      const request = ingestPerception({
        capturedAtMs: Date.now(),
        screenPlaybackAudio: state,
        ...shareDescriptionRef.current,
        screenShareActive: true,
        source: "screen_share",
      });
      pendingRequestRef.current = request;
      sentAt = now;
      sentState = state;
      void request
        .catch(() => {})
        .finally(() => {
          if (pendingRequestRef.current === request) pendingRequestRef.current = null;
        });
    }, 120);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", resumeAudio);
      source.disconnect();
      void audioContext.close().catch(() => {});
      setPlaybackAudio("unavailable");
    };
  }, [proactiveEnabled, sharing]);

  useEffect(() => {
    if (sharing && captureRequestSeq != null && captureRequestSeq !== observedRequestSeqRef.current) {
      observedRequestSeqRef.current = captureRequestSeq;
      void captureOnce(true, false, true);
    } else {
      observedRequestSeqRef.current = captureRequestSeq;
    }
  }, [captureOnce, captureRequestSeq, sharing]);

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
    capturePaused,
    changeOcrScope,
    ocrScope,
    playbackAudio,
    setCapturePaused,
    sharing,
    stream: sharing ? streamRef.current : null,
    startSharing,
    starting,
    stopSharing,
    toggleSharing,
  };
}
