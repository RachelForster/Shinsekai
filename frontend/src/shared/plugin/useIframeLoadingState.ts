import { useCallback, useEffect, useState, type RefObject } from "react";

export interface IframeLoadingState {
  isLoaded: boolean;
  markLoaded: () => void;
  resetLoaded: () => void;
}

export function useIframeLoadingState(
  src: string | null | undefined,
  iframeRef?: RefObject<HTMLIFrameElement | null>,
): IframeLoadingState {
  const normalizedSrc = typeof src === "string" ? src.trim() : "";
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  useEffect(() => {
    setLoadedSrc((current) => (current === normalizedSrc ? current : null));
  }, [normalizedSrc]);

  const markLoaded = useCallback(() => {
    if (!normalizedSrc) {
      return;
    }
    setLoadedSrc(normalizedSrc);
  }, [normalizedSrc]);

  const resetLoaded = useCallback(() => {
    setLoadedSrc(null);
  }, []);

  useEffect(() => {
    const element = iframeRef?.current;
    if (!element || !normalizedSrc) {
      return;
    }
    // React 18 only attaches a non-delegated "load" listener on <iframe>, not "error".
    const handleNativeError = () => {
      markLoaded();
    };
    element.addEventListener("error", handleNativeError);
    return () => {
      element.removeEventListener("error", handleNativeError);
    };
  }, [iframeRef, markLoaded, normalizedSrc]);

  return {
    isLoaded: Boolean(normalizedSrc) && loadedSrc === normalizedSrc,
    markLoaded,
    resetLoaded,
  };
}
