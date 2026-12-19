export type ScreenshotCaptureErrorCode = "cancelled" | "failed" | "unsupported";

export class ScreenshotCaptureError extends Error {
  readonly code: ScreenshotCaptureErrorCode;

  constructor(code: ScreenshotCaptureErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

function waitForVideoFrame(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new ScreenshotCaptureError("failed", "Video stream failed to load"));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new ScreenshotCaptureError("failed", "Timed out waiting for video frame"));
    }, 4000);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("loadeddata", onReady, { once: true });
    video.addEventListener("loadedmetadata", onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
  });
}

async function captureFrameFromStream(stream: MediaStream): Promise<File> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play().catch(() => {});
    await waitForVideoFrame(video);
    const width = Math.max(1, video.videoWidth || 1280);
    const height = Math.max(1, video.videoHeight || 720);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new ScreenshotCaptureError("failed", "2D canvas context unavailable");
    }
    context.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) {
      throw new ScreenshotCaptureError("failed", "Failed to encode screenshot PNG");
    }
    return new File([blob], `screenshot-${Date.now()}.png`, { type: "image/png" });
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

export async function captureScreenshotFile(activeStream?: MediaStream | null): Promise<File> {
  const hasLiveVideoTrack = Boolean(activeStream?.getVideoTracks().some((track) => track.readyState === "live"));
  if (activeStream && hasLiveVideoTrack) {
    return captureFrameFromStream(activeStream);
  }
  const getDisplayMedia = navigator?.mediaDevices?.getDisplayMedia?.bind(navigator.mediaDevices);
  if (!getDisplayMedia) {
    throw new ScreenshotCaptureError("unsupported");
  }
  let transientStream: MediaStream;
  try {
    transientStream = await getDisplayMedia({ audio: false, video: true });
  } catch (error) {
    const name = error && typeof error === "object" ? String((error as { name?: unknown }).name ?? "") : "";
    if (name === "AbortError" || name === "NotAllowedError") {
      throw new ScreenshotCaptureError("cancelled");
    }
    throw new ScreenshotCaptureError("failed", error instanceof Error ? error.message : String(error));
  }
  try {
    return await captureFrameFromStream(transientStream);
  } finally {
    for (const track of transientStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore cleanup failure on already-ended tracks.
      }
    }
  }
}
