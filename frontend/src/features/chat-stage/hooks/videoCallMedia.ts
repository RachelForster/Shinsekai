import type { MessageKey } from "../../../shared/i18n";

export type VideoCallFacingMode = "user" | "environment";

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
  facingMode: VideoCallFacingMode,
  preferExactFacing: boolean,
): Promise<MediaStream> {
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
