/// <reference types="vitest/jsdom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acquireDisplayScreenFrame,
  buildScreenshotFilename,
  captureFrameFromStream,
  isScreenCaptureSupported,
  mapScreenCaptureErrorToMessageKey,
  ScreenCaptureUnsupportedError,
  cropScreenFrameToFile,
  type CapturedScreenFrame,
} from "../../../shared/media/screenCapture";
import {
  applySelectionMove,
  applySelectionResize,
  isSelectionUsable,
  normalizedRectToPixels,
  normalizeRectFromPoints,
} from "../../../shared/media/screenRegionGeometry";

function makeDisplayStream(width = 1920, height = 1080) {
  const stop = vi.fn();
  const track = {
    addEventListener: vi.fn(),
    onended: null as null | (() => void),
    readyState: "live",
    removeEventListener: vi.fn(),
    stop,
  };
  const stream = {
    getAudioTracks: () => [],
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { height, stop, stream, track, width };
}

describe("screenRegionGeometry", () => {
  it("normalizes reverse drags and clamps out-of-bounds points", () => {
    expect(normalizeRectFromPoints({ x: 0.75, y: 0.8 }, { x: 0.25, y: 0.3 })).toEqual({
      height: 0.5,
      width: 0.5,
      x: 0.25,
      y: 0.3,
    });
    expect(normalizeRectFromPoints({ x: -0.5, y: 1.5 }, { x: 0.4, y: 0.5 })).toEqual({
      height: 0.5,
      width: 0.4,
      x: 0,
      y: 0.5,
    });
  });

  it("moves and resizes selections within unit bounds and minimum sizes", () => {
    const moved = applySelectionMove({ height: 0.3, width: 0.4, x: 0.5, y: 0.6 }, 0.5, -0.8);
    expect(moved.width).toBeCloseTo(0.4);
    expect(moved.height).toBeCloseTo(0.3);
    expect(moved.x).toBeCloseTo(0.6);
    expect(moved.y).toBeCloseTo(0);

    const origin = { height: 0.4, width: 0.4, x: 0.3, y: 0.3 };
    const resizedNw = applySelectionResize(origin, "nw", -0.1, -0.1, 0.05, 0.05);
    expect(resizedNw.x).toBeCloseTo(0.2);
    expect(resizedNw.y).toBeCloseTo(0.2);
    expect(resizedNw.width).toBeCloseTo(0.5);
    expect(resizedNw.height).toBeCloseTo(0.5);

    const clampedShrink = applySelectionResize(origin, "se", -0.6, -0.6, 0.1, 0.1);
    expect(clampedShrink.width).toBeCloseTo(0.1);
    expect(clampedShrink.height).toBeCloseTo(0.1);

    const resizedNe = applySelectionResize(origin, "ne", 0.2, -0.1, 0.05, 0.05);
    expect(resizedNe.x).toBeCloseTo(0.3);
    expect(resizedNe.y).toBeCloseTo(0.2);
    expect(resizedNe.width).toBeCloseTo(0.6);
    expect(resizedNe.height).toBeCloseTo(0.5);

    const resizedSw = applySelectionResize(origin, "sw", -0.1, 0.2, 0.05, 0.05);
    expect(resizedSw.x).toBeCloseTo(0.2);
    expect(resizedSw.y).toBeCloseTo(0.3);
    expect(resizedSw.width).toBeCloseTo(0.5);
    expect(resizedSw.height).toBeCloseTo(0.6);
  });

  it("converts normalized coordinates to pixels and validates minimum usable size", () => {
    expect(normalizedRectToPixels({ height: 0.25, width: 0.5, x: 0.1, y: 0.2 }, 1920, 1080)).toEqual({
      height: 270,
      width: 960,
      x: 192,
      y: 216,
    });
    expect(isSelectionUsable(null, 1920, 1080)).toBe(false);
    expect(isSelectionUsable({ height: 0.001, width: 0.5, x: 0, y: 0 }, 1000, 1000)).toBe(false);
    expect(isSelectionUsable({ height: 0.1, width: 0.1, x: 0.1, y: 0.1 }, 1000, 1000)).toBe(true);
  });
});

describe("screenCapture", () => {
  let origMediaDevices: MediaDevices | undefined;
  let origCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let origRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    origCreateObjectUrl = URL.createObjectURL;
    origRevokeObjectUrl = URL.revokeObjectURL;

    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:screen-frame"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1920 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 1080 });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    vi.restoreAllMocks();
  });

  it("detects support and maps errors to i18n keys", () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
    expect(isScreenCaptureSupported()).toBe(false);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia: vi.fn() },
    });
    expect(isScreenCaptureSupported()).toBe(true);

    expect(mapScreenCaptureErrorToMessageKey(new ScreenCaptureUnsupportedError())).toBe("screenshot.errorUnsupported");
    expect(mapScreenCaptureErrorToMessageKey(new DOMException("sec", "SecurityError"))).toBe(
      "screenshot.errorUnsupported",
    );
    expect(mapScreenCaptureErrorToMessageKey(new DOMException("denied", "NotAllowedError"))).toBe(
      "screenshot.errorPermissionDenied",
    );
    expect(mapScreenCaptureErrorToMessageKey(new Error("unknown"))).toBe("screenshot.errorCaptureFailed");
    expect(buildScreenshotFilename(new Date(2026, 4, 3, 9, 8, 7, 42))).toBe("screenshot-20260503-090807-042.png");
    expect(buildScreenshotFilename(new Date(2026, 4, 3, 9, 8, 7, 42), "image/jpeg", "clip")).toBe(
      "clip-20260503-090807-042.jpg",
    );
  });

  it("acquires a display frame and always stops tracks on success or failure", async () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["png-bytes"], { type: "image/png" })),
    );

    const display = makeDisplayStream();
    const getDisplayMedia = vi.fn().mockResolvedValue(display.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    const frame = await acquireDisplayScreenFrame();
    expect(getDisplayMedia).toHaveBeenCalledWith({ audio: false, video: true });
    expect(frame.width).toBe(1920);
    expect(frame.height).toBe(1080);
    expect(frame.previewUrl).toBe("blob:screen-frame");
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(display.stop).toHaveBeenCalledOnce();

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
    const failDisplay = makeDisplayStream();
    getDisplayMedia.mockResolvedValueOnce(failDisplay.stream);
    await expect(acquireDisplayScreenFrame()).rejects.toThrow("2D canvas context unavailable");
    expect(failDisplay.stop).toHaveBeenCalledOnce();
  });

  it("does not stop caller-owned stream in captureFrameFromStream", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["png-bytes"], { type: "image/png" })),
    );

    const shared = makeDisplayStream();
    const frame = await captureFrameFromStream(shared.stream);
    expect(frame.width).toBe(1920);
    expect(shared.stop).not.toHaveBeenCalled();
  });

  it("crops exact source pixels, scales when oversized, and supports toDataURL + JPEG size fallback", async () => {
    const drawImage = vi.fn();
    const createdCanvases: HTMLCanvasElement[] = [];
    const origCreateElement = document.createElement.bind(document);

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const element = origCreateElement(tagName);
      if (tagName.toLowerCase() === "canvas") {
        createdCanvases.push(element as HTMLCanvasElement);
      }
      return element;
    }) as typeof document.createElement);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, mime) => {
      if (mime === "image/jpeg") {
        cb(new Blob(["j"], { type: "image/jpeg" }));
        return;
      }
      cb(null);
    });
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,aGVsbG8=");

    const sourceCanvas = origCreateElement("canvas");
    const frame: CapturedScreenFrame = {
      canvas: sourceCanvas,
      height: 2000,
      previewUrl: "blob:source",
      width: 4000,
    };

    const pngFile = await cropScreenFrameToFile(
      frame,
      { height: 0.5, width: 0.5, x: 0.25, y: 0.25 },
      { maxSide: 1000 },
    );
    expect(pngFile.type).toBe("image/png");
    expect(pngFile.name).toMatch(/^screenshot-\d{8}-\d{6}-\d{3}\.png$/);
    expect(createdCanvases.at(-1)?.width).toBe(1000);
    expect(createdCanvases.at(-1)?.height).toBe(500);
    expect(drawImage).toHaveBeenCalledWith(sourceCanvas, 1000, 500, 2000, 1000, 0, 0, 1000, 500);

    const jpgFile = await cropScreenFrameToFile(frame, { height: 0.5, width: 0.5, x: 0, y: 0 }, { maxBytes: 2 });
    expect(jpgFile.type).toBe("image/jpeg");
    expect(jpgFile.name).toMatch(/\.jpg$/);
  });
});
