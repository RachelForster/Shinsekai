/// <reference types="vitest/jsdom" />

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acquireDisplayScreenFrame,
  buildScreenshotFilename,
  captureFrameFromBlob,
  captureFrameFromStream,
  isScreenCaptureSupported,
  mapScreenCaptureErrorToMessageKey,
  ScreenCaptureUnsupportedError,
  cropScreenFrameToFile,
  type CapturedScreenFrame,
} from "../../../shared/media/screenCapture";
import { acquireDirectScreenFrame } from "../../../shared/media/directScreenCapture";
import * as screenshotOverlayApi from "../../../shared/desktop/screenshotOverlayApi";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { createHttpPlatform } from "../../../shared/platform/httpPlatform";
import * as platformModule from "../../../shared/platform/platform";
import type { FilesPlatform, ShinsekaiPlatform } from "../../../shared/platform/types";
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
    vi.unstubAllGlobals();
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

  it("decodes PNG blobs in captureFrameFromBlob and reuses or revokes object URLs cleanly", async () => {
    let stubNaturalWidth = 1920;
    let stubNaturalHeight = 1080;
    let failDecode = false;
    class StubImage {
      naturalHeight = 0;
      naturalWidth = 0;
      onerror: null | (() => void) = null;
      onload: null | (() => void) = null;
      set src(_value: string) {
        queueMicrotask(() => {
          if (failDecode) {
            this.onerror?.();
            return;
          }
          this.naturalWidth = stubNaturalWidth;
          this.naturalHeight = stubNaturalHeight;
          this.onload?.();
        });
      }
    }
    vi.stubGlobal("Image", StubImage as unknown as typeof Image);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["scaled"], { type: "image/png" })),
    );

    const frame = await captureFrameFromBlob(new Blob(["png"], { type: "image/png" }));
    expect(frame.width).toBe(1920);
    expect(frame.height).toBe(1080);
    expect(frame.previewUrl).toBe("blob:screen-frame");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    stubNaturalWidth = 6000;
    stubNaturalHeight = 3000;
    const scaled = await captureFrameFromBlob(new Blob(["png"], { type: "image/png" }), { maxSide: 3000 });
    expect(scaled.width).toBe(3000);
    expect(scaled.height).toBe(1500);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:screen-frame");

    failDecode = true;
    await expect(captureFrameFromBlob(new Blob(["bad"], { type: "image/png" }))).rejects.toThrow(
      "Failed to decode captured screen image",
    );
  });

  it("acquires direct local screen frames via HTTP platform and falls back cleanly on 403/501", async () => {
    class StubImage {
      naturalHeight = 1080;
      naturalWidth = 1920;
      onerror: null | (() => void) = null;
      onload: null | (() => void) = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", StubImage as unknown as typeof Image);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );

    const pngBlob = new Blob(["png"], { type: "image/png" });
    const fetchMock = vi.fn().mockResolvedValue({
      blob: () => Promise.resolve(pngBlob),
      ok: true,
      status: 200,
    });
    vi.stubGlobal("fetch", fetchMock);

    const httpPlatform = createHttpPlatform("http://127.0.0.1:8787", "token-1");
    vi.spyOn(platformModule, "getPlatform").mockReturnValue(httpPlatform);
    vi.spyOn(screenshotOverlayApi, "getDesktopCurrentMonitorBounds").mockResolvedValue({
      height: 1080,
      width: 1920,
      x: 1920,
      y: 0,
    });

    const directFrame = await acquireDirectScreenFrame();
    expect(directFrame?.width).toBe(1920);
    expect(directFrame?.height).toBe(1080);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/api/media/screen-capture",
      expect.objectContaining({
        body: JSON.stringify({ bbox: { height: 1080, width: 1920, x: 1920, y: 0 } }),
        headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "token-1" }),
        method: "POST",
      }),
    );

    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      files: {
        captureScreen: vi
          .fn()
          .mockRejectedValue(new PlatformRequestError("local only", 403, "screen_capture_local_only")),
      } as Partial<FilesPlatform> as FilesPlatform,
    } as ShinsekaiPlatform);
    await expect(acquireDirectScreenFrame()).resolves.toBeNull();

    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      files: {} as Partial<FilesPlatform> as FilesPlatform,
    } as ShinsekaiPlatform);
    await expect(acquireDirectScreenFrame()).resolves.toBeNull();
  });
});
