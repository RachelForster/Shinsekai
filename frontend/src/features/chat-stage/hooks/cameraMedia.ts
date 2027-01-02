import type { MessageKey } from "../../../shared/i18n";

export type CameraFacingMode = "user" | "environment";
export type VideoCallFacingMode = CameraFacingMode;

export interface AcquireCameraStreamOptions {
  idealHeight?: number;
  idealWidth?: number;
}

export interface CaptureVideoFrameOptions {
  filename?: string;
  maxSide?: number;
  quality?: number;
}

const DEFAULT_IDEAL_WIDTH = 640;
const DEFAULT_IDEAL_HEIGHT = 480;
const DEFAULT_PHOTO_MAX_SIDE = 1920;
const DEFAULT_PHOTO_QUALITY = 0.9;

export class CameraUnsupportedError extends Error {
  constructor() {
    super("getUserMedia unavailable");
  }
}

function readErrorName(error: unknown): string | undefined {
  if (error instanceof DOMException) {
    return error.name;
  }
  return (error as { name?: string } | null)?.name;
}

export function mapCameraErrorToMessageKey(error: unknown): MessageKey {
  if (error instanceof CameraUnsupportedError) {
    return "chat.videoCall.errorUnsupported";
  }
  const errName = readErrorName(error);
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

export function stopMediaStream(stream: MediaStream | null) {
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

export async function acquireCameraStream(
  facingMode: CameraFacingMode,
  preferExactFacing: boolean,
  options?: AcquireCameraStreamOptions,
): Promise<MediaStream> {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") {
    throw new CameraUnsupportedError();
  }
  const idealWidth = options?.idealWidth ?? DEFAULT_IDEAL_WIDTH;
  const idealHeight = options?.idealHeight ?? DEFAULT_IDEAL_HEIGHT;

  const attempts: MediaStreamConstraints[] = [];
  if (preferExactFacing) {
    attempts.push({
      audio: false,
      video: { facingMode: { exact: facingMode }, height: { ideal: idealHeight }, width: { ideal: idealWidth } },
    });
  }
  attempts.push({
    audio: false,
    video: { facingMode: { ideal: facingMode }, height: { ideal: idealHeight }, width: { ideal: idealWidth } },
  });
  attempts.push({ audio: false, video: true });

  let lastError: unknown;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      const errName = readErrorName(error);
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

export function resolveTrackFacingMode(stream: MediaStream, fallback: CameraFacingMode): CameraFacingMode {
  const track = stream.getVideoTracks()[0];
  const facing = track?.getSettings?.().facingMode;
  if (facing === "user" || facing === "environment") {
    return facing;
  }
  return fallback;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

export function buildCapturedPhotoFilename(now = new Date()): string {
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hours = pad(now.getHours());
  const minutes = pad(now.getMinutes());
  const seconds = pad(now.getSeconds());
  const millis = pad(now.getMilliseconds(), 3);
  return `photo-${year}${month}${day}-${hours}${minutes}${seconds}-${millis}.jpg`;
}

function computePhotoDimensions(sourceWidth: number, sourceHeight: number, maxSide: number) {
  const safeMax = Math.max(2, Math.round(maxSide || DEFAULT_PHOTO_MAX_SIDE));
  const longest = Math.max(sourceWidth, sourceHeight);
  const scale = longest > safeMax ? safeMax / longest : 1;
  const width = Math.max(2, Math.round((sourceWidth * scale) / 2) * 2);
  const height = Math.max(2, Math.round((sourceHeight * scale) / 2) * 2);
  return { height, width };
}

function dataUrlToBlob(dataUrl: string): Blob | null {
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
  const mimeType = mimeMatch?.[1] || "image/jpeg";
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function encodeCanvasJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const fallbackToDataUrl = () => {
      try {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        const blob = dataUrlToBlob(dataUrl);
        if (!blob || blob.size === 0) {
          reject(new Error("Captured photo blob is empty"));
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
          "image/jpeg",
          quality,
        );
      } catch {
        fallbackToDataUrl();
      }
      return;
    }

    fallbackToDataUrl();
  });
}

export async function captureVideoFrameToFile(
  video: HTMLVideoElement,
  options?: CaptureVideoFrameOptions,
): Promise<File> {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!(sourceWidth > 0 && sourceHeight > 0)) {
    throw new Error("Video frame is not ready");
  }

  const maxSide = options?.maxSide ?? DEFAULT_PHOTO_MAX_SIDE;
  const quality = options?.quality ?? DEFAULT_PHOTO_QUALITY;
  const filename = options?.filename ?? buildCapturedPhotoFilename();
  const { width, height } = computePhotoDimensions(sourceWidth, sourceHeight, maxSide);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }
  ctx.drawImage(video, 0, 0, width, height);

  const blob = await encodeCanvasJpegBlob(canvas, quality);
  return new File([blob], filename, { type: "image/jpeg" });
}

export function createCameraPreviewUrl(file: File): string {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    return URL.createObjectURL(file);
  }
  return "";
}

export function revokeCameraPreviewUrl(url?: string | null) {
  if (!url || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
    return;
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore URL cleanup error
  }
}
