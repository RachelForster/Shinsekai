import { useCallback, useEffect, useRef, useState } from "react";

import type { MessageKey } from "../i18n";
import {
  acquireDisplayScreenFrame,
  captureFrameFromStream,
  cropScreenFrameToFile,
  isScreenCaptureAbortError,
  isScreenCaptureCancelError,
  mapScreenCaptureErrorToMessageKey,
  revokeScreenFrame,
  type CapturedScreenFrame,
} from "../media/screenCapture";
import {
  FULL_SCREEN_RECT,
  isSelectionUsable,
  normalizedRectToPixels,
  type NormalizedRect,
} from "../media/screenRegionGeometry";

export type RegionScreenshotPhase = "idle" | "capturing" | "selecting" | "error";

export interface RegionScreenshotConfirmMeta {
  height: number;
  rect: NormalizedRect;
  width: number;
}

export interface UseRegionScreenshotOptions {
  externalStream?: MediaStream | null;
  filenamePrefix?: string;
  maxBytes?: number;
  maxOutputSide?: number;
  onClose?: () => void;
  onConfirm: (file: File, meta: RegionScreenshotConfirmMeta) => void;
  open: boolean;
}

function hasLiveVideoTrack(stream: MediaStream | null | undefined): stream is MediaStream {
  return Boolean(stream && stream.getVideoTracks().some((track) => track.readyState !== "ended"));
}

export function useRegionScreenshot({
  externalStream = null,
  filenamePrefix,
  maxBytes,
  maxOutputSide,
  onClose,
  onConfirm,
  open,
}: UseRegionScreenshotOptions) {
  const [phase, setPhase] = useState<RegionScreenshotPhase>("idle");
  const [frame, setFrame] = useState<CapturedScreenFrame | null>(null);
  const [selection, setSelection] = useState<NormalizedRect | null>(null);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [cropErrorKey, setCropErrorKey] = useState<MessageKey | null>(null);
  const [reselecting, setReselecting] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const generationRef = useRef(0);
  const frameRef = useRef<CapturedScreenFrame | null>(null);
  const confirmingRef = useRef(false);
  const externalStreamRef = useRef(externalStream);
  externalStreamRef.current = externalStream;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const replaceFrame = useCallback((nextFrame: CapturedScreenFrame | null) => {
    const previous = frameRef.current;
    frameRef.current = nextFrame;
    setFrame(nextFrame);
    if (previous && previous !== nextFrame) {
      revokeScreenFrame(previous);
    }
  }, []);

  const resetAll = useCallback(() => {
    generationRef.current += 1;
    confirmingRef.current = false;
    replaceFrame(null);
    setSelection(null);
    setErrorKey(null);
    setCropErrorKey(null);
    setReselecting(false);
    setConfirming(false);
    setPhase("idle");
  }, [replaceFrame]);

  const startInitialCapture = useCallback(async () => {
    const generation = ++generationRef.current;
    replaceFrame(null);
    setSelection(null);
    setErrorKey(null);
    setCropErrorKey(null);
    setReselecting(false);
    setConfirming(false);
    confirmingRef.current = false;
    setPhase("capturing");

    const liveExternal = externalStreamRef.current;
    try {
      let captured: CapturedScreenFrame;
      if (hasLiveVideoTrack(liveExternal)) {
        try {
          captured = await captureFrameFromStream(liveExternal);
        } catch {
          if (generation !== generationRef.current) {
            return;
          }
          captured = await acquireDisplayScreenFrame();
        }
      } else {
        captured = await acquireDisplayScreenFrame();
      }
      if (generation !== generationRef.current) {
        revokeScreenFrame(captured);
        return;
      }
      replaceFrame(captured);
      setPhase("selecting");
    } catch (error) {
      if (generation !== generationRef.current) {
        return;
      }
      if (isScreenCaptureAbortError(error)) {
        setPhase("idle");
        onCloseRef.current?.();
        return;
      }
      setErrorKey(mapScreenCaptureErrorToMessageKey(error));
      setPhase("error");
    }
  }, [replaceFrame]);

  useEffect(() => {
    if (!open) {
      resetAll();
      return;
    }
    void startInitialCapture();
    return () => {
      resetAll();
    };
  }, [open, resetAll, startInitialCapture]);

  const reselectSource = useCallback(async () => {
    if (!open || reselecting || confirmingRef.current) {
      return;
    }
    const baseGeneration = generationRef.current;
    setReselecting(true);
    setCropErrorKey(null);
    try {
      const captured = await acquireDisplayScreenFrame();
      if (baseGeneration !== generationRef.current) {
        revokeScreenFrame(captured);
        return;
      }
      replaceFrame(captured);
      setSelection(null);
      setErrorKey(null);
      setPhase("selecting");
    } catch (error) {
      if (baseGeneration !== generationRef.current) {
        return;
      }
      if (frameRef.current) {
        if (!isScreenCaptureCancelError(error)) {
          setCropErrorKey(mapScreenCaptureErrorToMessageKey(error));
        }
      } else if (isScreenCaptureAbortError(error)) {
        onCloseRef.current?.();
      } else {
        setErrorKey(mapScreenCaptureErrorToMessageKey(error));
        setPhase("error");
      }
    } finally {
      if (baseGeneration === generationRef.current) {
        setReselecting(false);
      }
    }
  }, [open, replaceFrame, reselecting]);

  const updateSelection = useCallback((nextSelection: NormalizedRect | null) => {
    setSelection(nextSelection);
    setCropErrorKey(null);
  }, []);

  const selectFullFrame = useCallback(() => {
    setSelection(FULL_SCREEN_RECT);
    setCropErrorKey(null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelection(null);
    setCropErrorKey(null);
  }, []);

  const confirmSelection = useCallback(async () => {
    const activeFrame = frameRef.current;
    if (
      !activeFrame ||
      !selection ||
      !isSelectionUsable(selection, activeFrame.width, activeFrame.height) ||
      confirmingRef.current ||
      reselecting
    ) {
      return;
    }
    const generation = generationRef.current;
    confirmingRef.current = true;
    setConfirming(true);
    setCropErrorKey(null);
    try {
      const file = await cropScreenFrameToFile(activeFrame, selection, {
        filenamePrefix,
        maxBytes,
        maxSide: maxOutputSide,
      });
      if (generation !== generationRef.current) {
        return;
      }
      const px = normalizedRectToPixels(selection, activeFrame.width, activeFrame.height);
      onConfirmRef.current(file, {
        height: px.height,
        rect: selection,
        width: px.width,
      });
    } catch {
      if (generation === generationRef.current) {
        setCropErrorKey("screenshot.errorCropFailed");
      }
    } finally {
      if (generation === generationRef.current) {
        confirmingRef.current = false;
        setConfirming(false);
      }
    }
  }, [filenamePrefix, maxBytes, maxOutputSide, reselecting, selection]);

  const retry = useCallback(() => {
    if (!open) {
      return;
    }
    void startInitialCapture();
  }, [open, startInitialCapture]);

  const hasUsableSelection = Boolean(frame && isSelectionUsable(selection, frame.width, frame.height));

  return {
    clearSelection,
    confirmSelection,
    confirming,
    cropErrorKey,
    errorKey,
    frame,
    hasUsableSelection,
    phase,
    reselectSource,
    reselecting,
    retry,
    selectFullFrame,
    selection,
    setSelection: updateSelection,
  };
}
