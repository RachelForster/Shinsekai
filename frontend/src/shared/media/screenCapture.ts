import type { MessageKey } from "../i18n";
import { normalizedRectToPixels, type NormalizedRect, type PixelRect } from "./screenRegionGeometry";

export type { NormalizedRect, PixelRect };

export interface CapturedScreenFrame {
  canvas: HTMLCanvasElement;
  height: number;
  previewUrl: string;
  width: number;
}

export interface AcquireDisplayScreenFrameOptions {
  maxSide?: number;
}

export interface CropScreenFrameOptions {
  filename?: string;
  filenamePrefix?: string;
  maxBytes?: number;
  maxSide?: number;
  mimeType?: "image/png" | "image/jpeg";
  quality?: number;
}

const DEFAULT_FRAME_MAX_SIDE = 4096;
const DEFAULT_OUTPUT_MAX_SIDE = 2560;
const DEFAULT_OUTPUT_MAX_BYTES = 18 * 1024 * 1024;
const DEFAULT_JPEG_QUALITY = 0.92;
const VIDEO_READY_TIMEOUT_MS = 10_000;
const VIDEO_FRAME_FALLBACK_MS = 150;

export class ScreenCaptureUnsupportedError extends Error {
  constructor() {
    super("getDisplayMedia unavailable");
  }
}

function readErrorName(error: unknown): string | undefined {
  if (error instanceof DOMException) {
    return error.name;
  }
  return (error as { name?: string } | null)?.name;
}

export function isScreenCaptureSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

export function isScreenCaptureAbortError(error: unknown): boolean {
  return readErrorName(error) === "AbortError";
}

export function isScreenCaptureCancelError(error: unknown): boolean {
  const errName = readErrorName(error);
  return errName === "AbortError" || errName === "NotAllowedError" || errName === "PermissionDeniedError";
}

export function mapScreenCaptureErrorToMessageKey(error: unknown): MessageKey {
  if (error instanceof ScreenCaptureUnsupportedError) {
    return "screenshot.errorUnsupported";
  }
  const errName = readErrorName(error);
  if (errName === "SecurityError") {
    return "screenshot.errorUnsupported";
  }
  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return "screenshot.errorPermissionDenied";
  }
  return "screenshot.errorCaptureFailed";
}

export function stopDisplayStream(stream: MediaStream | null): void {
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

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

export function buildScreenshotFilename(
  now = new Date(),
  mimeType: "image/png" | "image/jpeg" = "image/png",
  prefix = "screenshot",
): string {
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hours = pad(now.getHours());
  const minutes = pad(now.getMinutes());
  const seconds = pad(now.getSeconds());
  const millis = pad(now.getMilliseconds(), 3);
  const ext = mimeType === "image/jpeg" ? "jpg" : "png";
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, "") || "screenshot";
  return `${safePrefix}-${year}${month}${day}-${hours}${minutes}${seconds}-${millis}.${ext}`;
}

export function revokeScreenFrame(frame: CapturedScreenFrame | null): void {
  if (!frame) {
    return;
  }
  if (frame.previewUrl.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(frame.previewUrl);
  }
}

function computeBoundedDimensions(sourceWidth: number, sourceHeight: number, maxSide: number) {
  const safeMax = Math.max(2, Math.round(maxSide));
  const longest = Math.max(sourceWidth, sourceHeight);
  const scale = longest > safeMax ? safeMax / longest : 1;
  return {
    height: Math.max(1, Math.round(sourceHeight * scale)),
    width: Math.max(1, Math.round(sourceWidth * scale)),
  };
}

function dataUrlToBlob(dataUrl: string, fallbackMime: string): Blob | null {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) {
    return null;
  }
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  if (!payload || !header.includes(";base64")) {
    return null;
  }
  const mimeMatch = header.match(/^data:([^;,]+)/i);
  const mimeType = mimeMatch?.[1] || fallbackMime;
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: "image/png" | "image/jpeg",
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const fallbackToDataUrl = () => {
      try {
        const dataUrl = mimeType === "image/jpeg" ? canvas.toDataURL(mimeType, quality) : canvas.toDataURL(mimeType);
        const blob = dataUrlToBlob(dataUrl, mimeType);
        if (!blob || blob.size === 0) {
          reject(new Error("Encoded screen capture blob is empty"));
          return;
        }
        resolve(blob);
      } catch (error) {
        reject(error);
      }
    };

    if (typeof canvas.toBlob === "function") {
      try {
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size > 0) {
              resolve(blob);
            } else {
              fallbackToDataUrl();
            }
          },
          mimeType,
          mimeType === "image/jpeg" ? quality : undefined,
        );
      } catch {
        fallbackToDataUrl();
      }
      return;
    }

    fallbackToDataUrl();
  });
}

function waitForReadyVideo(video: HTMLVideoElement, track: MediaStreamTrack): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadeddata", handleReady);
      video.removeEventListener("canplay", handleReady);
      video.removeEventListener("loadedmetadata", handleReady);
      video.removeEventListener("resize", handleReady);
      video.removeEventListener("error", handleError);
      track.removeEventListener?.("ended", handleEnded);
    };
    const handleReady = () => {
      if (settled || video.readyState < 2 || !(video.videoWidth > 0 && video.videoHeight > 0)) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    const handleError = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error("Video element failed while capturing screen frame"));
    };
    const handleEnded = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error("Screen stream ended before a frame was captured"));
    };
    const timer = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error("Timed out waiting for screen capture frame"));
    }, VIDEO_READY_TIMEOUT_MS);

    video.addEventListener("loadeddata", handleReady);
    video.addEventListener("canplay", handleReady);
    video.addEventListener("loadedmetadata", handleReady);
    video.addEventListener("resize", handleReady);
    video.addEventListener("error", handleError);
    track.addEventListener?.("ended", handleEnded);
  });
}

function waitForPresentedFrame(video: HTMLVideoElement): Promise<void> {
  const videoWithCallback = video as HTMLVideoElement & {
    cancelVideoFrameCallback?: (handle: number) => void;
    requestVideoFrameCallback?: (cb: () => void) => number;
  };
  if (typeof videoWithCallback.requestVideoFrameCallback !== "function") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    let handle: number | undefined;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      if (handle !== undefined && typeof videoWithCallback.cancelVideoFrameCallback === "function") {
        try {
          videoWithCallback.cancelVideoFrameCallback(handle);
        } catch {
          // ignore
        }
      }
      resolve();
    };
    const timer = window.setTimeout(finish, VIDEO_FRAME_FALLBACK_MS);
    handle = videoWithCallback.requestVideoFrameCallback(finish);
  });
}

function encodeCanvasPreviewUrl(canvas: HTMLCanvasElement): Promise<string> {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    return encodeCanvasBlob(canvas, "image/png", 1).then((blob) => URL.createObjectURL(blob));
  }
  return Promise.resolve(canvas.toDataURL("image/png"));
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read captured screen image"));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read captured screen image"));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to decode captured screen image"));
    image.src = src;
  });
}

export async function captureFrameFromBlob(
  blob: Blob,
  options?: AcquireDisplayScreenFrameOptions,
): Promise<CapturedScreenFrame> {
  const canCreateObjectUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
  const sourceUrl = canCreateObjectUrl ? URL.createObjectURL(blob) : await readBlobAsDataUrl(blob);
  let reuseSourceUrl = false;

  try {
    const image = await loadImageElement(sourceUrl);
    const naturalWidth = image.naturalWidth || image.width;
    const naturalHeight = image.naturalHeight || image.height;
    if (!(naturalWidth > 0 && naturalHeight > 0)) {
      throw new Error("Captured screen image dimensions are unavailable");
    }

    const { width, height } = computeBoundedDimensions(
      naturalWidth,
      naturalHeight,
      options?.maxSide ?? DEFAULT_FRAME_MAX_SIDE,
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas context unavailable");
    }
    ctx.drawImage(image, 0, 0, width, height);

    let previewUrl: string;
    if (width === naturalWidth && height === naturalHeight) {
      previewUrl = sourceUrl;
      reuseSourceUrl = true;
    } else {
      previewUrl = await encodeCanvasPreviewUrl(canvas);
    }

    return {
      canvas,
      height,
      previewUrl,
      width,
    };
  } finally {
    if (
      !reuseSourceUrl &&
      sourceUrl.startsWith("blob:") &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      URL.revokeObjectURL(sourceUrl);
    }
  }
}

export async function captureFrameFromStream(
  stream: MediaStream,
  options?: AcquireDisplayScreenFrameOptions,
): Promise<CapturedScreenFrame> {
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack || videoTrack.readyState === "ended") {
    throw new Error("No live video track available for screen capture");
  }

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;

  try {
    const playResult = video.play();
    if (playResult && typeof playResult.catch === "function") {
      void playResult.catch(() => {});
    }
    await waitForReadyVideo(video, videoTrack);
    await waitForPresentedFrame(video);

    if (!(video.videoWidth > 0 && video.videoHeight > 0)) {
      throw new Error("Screen capture video dimensions are unavailable");
    }

    const { width, height } = computeBoundedDimensions(
      video.videoWidth,
      video.videoHeight,
      options?.maxSide ?? DEFAULT_FRAME_MAX_SIDE,
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas context unavailable");
    }
    ctx.drawImage(video, 0, 0, width, height);

    const previewUrl = await encodeCanvasPreviewUrl(canvas);

    return {
      canvas,
      height,
      previewUrl,
      width,
    };
  } finally {
    try {
      video.pause();
    } catch {
      // ignore pause failure on unmounted element
    }
    video.srcObject = null;
  }
}

export function hasLiveVideoTrack(stream: MediaStream | null | undefined): stream is MediaStream {
  return Boolean(stream && stream.getVideoTracks().some((track) => track.readyState !== "ended"));
}

export async function acquireDisplayScreenFrame(
  options?: AcquireDisplayScreenFrameOptions,
): Promise<CapturedScreenFrame> {
  if (!isScreenCaptureSupported()) {
    throw new ScreenCaptureUnsupportedError();
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    audio: false,
    video: true,
  });
  try {
    return await captureFrameFromStream(stream, options);
  } finally {
    stopDisplayStream(stream);
  }
}

export async function cropScreenFrameToFile(
  frame: CapturedScreenFrame,
  rect: NormalizedRect,
  options?: CropScreenFrameOptions,
): Promise<File> {
  const px = normalizedRectToPixels(rect, frame.width, frame.height);
  if (!(px.width > 0 && px.height > 0)) {
    throw new Error("Selected screen region is empty");
  }

  const maxSide = options?.maxSide ?? DEFAULT_OUTPUT_MAX_SIDE;
  const maxBytes = options?.maxBytes ?? DEFAULT_OUTPUT_MAX_BYTES;
  const requestedMime = options?.mimeType ?? "image/png";
  const quality = options?.quality ?? DEFAULT_JPEG_QUALITY;
  const { width: outW, height: outH } = computeBoundedDimensions(px.width, px.height, maxSide);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }
  ctx.drawImage(frame.canvas, px.x, px.y, px.width, px.height, 0, 0, outW, outH);

  let resolvedMime: "image/png" | "image/jpeg" = requestedMime;
  let blob = await encodeCanvasBlob(canvas, resolvedMime, resolvedMime === "image/jpeg" ? quality : 1);
  if (resolvedMime === "image/png" && blob.size > maxBytes) {
    const jpegBlob = await encodeCanvasBlob(canvas, "image/jpeg", quality);
    if (jpegBlob.size > 0 && jpegBlob.size < blob.size) {
      blob = jpegBlob;
      resolvedMime = "image/jpeg";
    }
  }

  const filename =
    options?.filename ?? buildScreenshotFilename(new Date(), resolvedMime, options?.filenamePrefix ?? "screenshot");
  return new File([blob], filename, { type: resolvedMime });
}
