import { getDesktopCurrentMonitorBounds } from "../desktop/screenshotOverlayApi";
import { PlatformRequestError } from "../platform/errors";
import { getPlatform } from "../platform/platform";
import type { ScreenCaptureRequest } from "../platform/types";
import { captureFrameFromBlob, type AcquireDisplayScreenFrameOptions, type CapturedScreenFrame } from "./screenCapture";

const FALLBACK_ERROR_CODES = new Set(["screen_capture_unavailable", "screen_capture_local_only"]);
const FALLBACK_HTTP_STATUSES = new Set([403, 404, 501]);

function isDirectCaptureFallbackError(error: unknown): boolean {
  if (error instanceof PlatformRequestError) {
    return (
      (error.errorCode ? FALLBACK_ERROR_CODES.has(error.errorCode) : false) || FALLBACK_HTTP_STATUSES.has(error.status)
    );
  }
  const candidate = error as { errorCode?: string; status?: number } | null;
  if (!candidate) {
    return false;
  }
  return (
    (candidate.errorCode ? FALLBACK_ERROR_CODES.has(candidate.errorCode) : false) ||
    (typeof candidate.status === "number" ? FALLBACK_HTTP_STATUSES.has(candidate.status) : false)
  );
}

async function buildDirectCaptureRequest(options?: AcquireDisplayScreenFrameOptions): Promise<ScreenCaptureRequest> {
  const maxSide = options?.maxSide;
  const monitorBounds = await getDesktopCurrentMonitorBounds();
  if (monitorBounds) {
    return {
      bbox: monitorBounds,
      ...(maxSide ? { maxSide } : {}),
    };
  }

  if (typeof window !== "undefined") {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    return {
      ...(maxSide ? { maxSide } : {}),
      point: {
        x: Math.round((window.screenX + window.outerWidth / 2) * dpr),
        y: Math.round((window.screenY + window.outerHeight / 2) * dpr),
      },
    };
  }

  return maxSide ? { maxSide } : {};
}

export async function acquireDirectScreenFrame(
  options?: AcquireDisplayScreenFrameOptions,
): Promise<CapturedScreenFrame | null> {
  let captureScreen: ((request?: ScreenCaptureRequest) => Promise<Blob>) | undefined;
  try {
    captureScreen = getPlatform().files.captureScreen;
  } catch {
    return null;
  }
  if (typeof captureScreen !== "function") {
    return null;
  }

  const request = await buildDirectCaptureRequest(options);
  try {
    const blob = await captureScreen(request);
    return await captureFrameFromBlob(blob, options);
  } catch (error) {
    if (isDirectCaptureFallbackError(error)) {
      return null;
    }
    throw error;
  }
}
