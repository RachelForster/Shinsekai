/// <reference types="vitest/jsdom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acquireCameraStream,
  buildCapturedPhotoFilename,
  captureVideoFrameToFile,
  mapCameraErrorToMessageKey,
  resolveTrackFacingMode,
  stopMediaStream,
} from "../../../features/chat-stage/hooks/cameraMedia";

function makeFakeStream(options?: { facingMode?: string; stop?: () => void }) {
  const stop = options?.stop ?? vi.fn();
  const track = {
    getSettings: () => ({ facingMode: options?.facingMode }),
    onended: (() => {}) as null | (() => void),
    readyState: "live",
    stop,
  };
  return {
    stop,
    stream: {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
    track,
  };
}

describe("cameraMedia", () => {
  let origMediaDevices: MediaDevices | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    vi.restoreAllMocks();
  });

  it("requests exact, ideal, and fallback video constraints in order with custom resolution", async () => {
    const { stream } = makeFakeStream({ facingMode: "environment" });
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Overconstrained", "OverconstrainedError"))
      .mockResolvedValueOnce(stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const acquired = await acquireCameraStream("environment", true, { idealHeight: 720, idealWidth: 1280 });
    expect(acquired).toBe(stream);
    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: false,
      video: { facingMode: { exact: "environment" }, height: { ideal: 720 }, width: { ideal: 1280 } },
    });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: false,
      video: { facingMode: { ideal: "environment" }, height: { ideal: 720 }, width: { ideal: 1280 } },
    });
  });

  it("bails out immediately on permission or hardware errors and maps error keys", async () => {
    const permissionErr = new DOMException("Denied", "NotAllowedError");
    const getUserMedia = vi.fn().mockRejectedValue(permissionErr);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    await expect(acquireCameraStream("user", true)).rejects.toBe(permissionErr);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(mapCameraErrorToMessageKey(permissionErr)).toBe("chat.videoCall.errorPermissionDenied");
    expect(mapCameraErrorToMessageKey(new DOMException("None", "NotFoundError"))).toBe("chat.videoCall.errorNoCamera");
    expect(mapCameraErrorToMessageKey(new DOMException("Busy", "NotReadableError"))).toBe(
      "chat.videoCall.errorCameraBusy",
    );
    expect(mapCameraErrorToMessageKey(new DOMException("Insecure", "SecurityError"))).toBe(
      "chat.videoCall.errorUnsupported",
    );

    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    await expect(acquireCameraStream("user", false)).rejects.toSatisfy(
      (err) => mapCameraErrorToMessageKey(err) === "chat.videoCall.errorUnsupported",
    );
  });

  it("stops tracks cleanly and resolves track facing mode with fallback", () => {
    const env = makeFakeStream({ facingMode: "environment" });
    expect(resolveTrackFacingMode(env.stream, "user")).toBe("environment");

    const unknown = makeFakeStream({ facingMode: undefined });
    expect(resolveTrackFacingMode(unknown.stream, "user")).toBe("user");

    stopMediaStream(env.stream);
    expect(env.stop).toHaveBeenCalledOnce();
    expect(env.track.onended).toBeNull();
    stopMediaStream(null);
  });

  it("builds unique ASCII JPEG filenames", () => {
    const name = buildCapturedPhotoFilename(new Date(2026, 11, 8, 9, 5, 7, 42));
    expect(name).toBe("photo-20261208-090507-042.jpg");
  });

  it("captures scaled JPEG files via toBlob and falls back to toDataURL when toBlob returns null or is missing", async () => {
    const drawImage = vi.fn();
    const createdCanvases: HTMLCanvasElement[] = [];
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === "canvas") {
        createdCanvases.push(el as HTMLCanvasElement);
      }
      return el;
    }) as typeof document.createElement);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
    );

    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 3840 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 2160 });

    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((cb) => cb(new Blob(["jpeg-data"], { type: "image/jpeg" })));

    const scaledFile = await captureVideoFrameToFile(video, { filename: "snap.jpg", maxSide: 1920, quality: 0.9 });
    expect(scaledFile.name).toBe("snap.jpg");
    expect(scaledFile.type).toBe("image/jpeg");
    expect(scaledFile.size).toBe(9);
    expect(createdCanvases[0]?.width).toBe(1920);
    expect(createdCanvases[0]?.height).toBe(1080);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1920, 1080);

    // Smaller frames should not upscale
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 640 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 480 });
    toBlobSpy.mockImplementation((cb) => cb(null));
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,QUJD");

    const fallbackFile = await captureVideoFrameToFile(video);
    expect(createdCanvases[1]?.width).toBe(640);
    expect(createdCanvases[1]?.height).toBe(480);
    expect(fallbackFile.type).toBe("image/jpeg");
    expect(fallbackFile.size).toBe(3);

    // Missing toBlob entirely
    Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", { configurable: true, value: undefined });
    const noToBlobFile = await captureVideoFrameToFile(video);
    expect(noToBlobFile.size).toBe(3);
  });

  it("rejects when video dimensions are zero", async () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 0 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 0 });
    await expect(captureVideoFrameToFile(video)).rejects.toThrow("Video frame is not ready");
  });
});
