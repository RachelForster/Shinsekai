/// <reference types="vitest/jsdom" />

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as screenshotOverlayApi from "../../../shared/desktop/screenshotOverlayApi";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { PlatformRequestError } from "../../../shared/platform/errors";
import * as platformModule from "../../../shared/platform/platform";
import type { FilesPlatform, ShinsekaiPlatform } from "../../../shared/platform/types";
import { RegionScreenshotDialog, type RegionScreenshotConfirmMeta } from "../../../shared/ui";

function makeDisplayStream() {
  const stop = vi.fn();
  const track = {
    addEventListener: vi.fn(),
    onended: null as null | (() => void),
    readyState: "live",
    removeEventListener: vi.fn(),
    stop,
  };
  return {
    stop,
    stream: {
      getAudioTracks: () => [],
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
  };
}

function mockSelectorBounds(element: HTMLElement) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () =>
      ({
        bottom: 550,
        height: 500,
        left: 100,
        right: 1100,
        top: 50,
        width: 1000,
        x: 100,
        y: 50,
      }) as DOMRect,
  });
}

function dispatchPointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  options: { button?: number; clientX: number; clientY: number; pointerId: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: options.button ?? 0,
    clientX: options.clientX,
    clientY: options.clientY,
  });
  Object.defineProperty(event, "pointerId", { value: options.pointerId });
  fireEvent(target, event);
}

describe("RegionScreenshotDialog", () => {
  let origMediaDevices: MediaDevices | undefined;
  let origCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let origRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    origCreateObjectUrl = URL.createObjectURL;
    origRevokeObjectUrl = URL.revokeObjectURL;

    let urlCounter = 0;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => `blob:screenshot-frame-${++urlCounter}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, mime) =>
      cb(new Blob(["image-bytes"], { type: mime || "image/png" })),
    );
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 2000 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 1000 });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("captures a frozen screen frame, lets user drag a rectangle, and exports the cropped file", async () => {
    const display = makeDisplayStream();
    const getDisplayMedia = vi.fn().mockResolvedValue(display.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    const onClose = vi.fn();
    const onConfirm = vi.fn<(file: File, meta: RegionScreenshotConfirmMeta) => void>();
    render(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={onClose} onConfirm={onConfirm} open />
      </I18nProvider>,
    );

    const stage = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    mockSelectorBounds(stage);
    expect(display.stop).toHaveBeenCalledOnce();

    const confirmButton = screen.getByRole("button", { name: "Use screenshot" });
    expect(confirmButton).toBeDisabled();

    dispatchPointer(stage, "pointerdown", { button: 0, clientX: 200, clientY: 150, pointerId: 1 });
    dispatchPointer(stage, "pointermove", { clientX: 700, clientY: 400, pointerId: 1 });
    dispatchPointer(stage, "pointerup", { clientX: 700, clientY: 400, pointerId: 1 });

    expect(screen.getByText("1000 × 500")).toBeInTheDocument();
    expect(confirmButton).toBeEnabled();

    fireEvent.click(confirmButton);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));

    const [file, meta] = onConfirm.mock.calls[0]!;
    expect(file.type).toBe("image/png");
    expect(file.name).toMatch(/^screenshot-\d{8}-\d{6}-\d{3}\.png$/);
    expect(meta.width).toBe(1000);
    expect(meta.height).toBe(500);
    expect(meta.rect.x).toBeCloseTo(0.1);
    expect(meta.rect.y).toBeCloseTo(0.2);
    expect(meta.rect.width).toBeCloseTo(0.5);
    expect(meta.rect.height).toBeCloseTo(0.5);
  });

  it("supports move, handle resize, Full screen, Clear, double-click and Enter confirm", async () => {
    const display = makeDisplayStream();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(display.stream) },
    });

    const onConfirm = vi.fn();
    render(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={vi.fn()} onConfirm={onConfirm} open />
      </I18nProvider>,
    );

    const stage = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    mockSelectorBounds(stage);

    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(screen.getByText("2000 × 1000")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Use screenshot" })).toBeDisabled();

    dispatchPointer(stage, "pointerdown", { button: 0, clientX: 300, clientY: 150, pointerId: 2 });
    dispatchPointer(stage, "pointermove", { clientX: 700, clientY: 350, pointerId: 2 });
    dispatchPointer(stage, "pointerup", { clientX: 700, clientY: 350, pointerId: 2 });
    expect(screen.getByText("800 × 400")).toBeInTheDocument();

    const box = stage.querySelector(".screen-region-selector__box") as HTMLElement;
    dispatchPointer(box, "pointerdown", { button: 0, clientX: 400, clientY: 200, pointerId: 3 });
    dispatchPointer(box, "pointermove", { clientX: 500, clientY: 250, pointerId: 3 });
    dispatchPointer(box, "pointerup", { clientX: 500, clientY: 250, pointerId: 3 });
    expect(screen.getByText("800 × 400")).toBeInTheDocument();

    const seHandle = stage.querySelector('[data-handle="se"]') as HTMLElement;
    dispatchPointer(seHandle, "pointerdown", { button: 0, clientX: 800, clientY: 400, pointerId: 4 });
    dispatchPointer(seHandle, "pointermove", { clientX: 900, clientY: 450, pointerId: 4 });
    dispatchPointer(seHandle, "pointerup", { clientX: 900, clientY: 450, pointerId: 4 });
    expect(screen.getByText("1000 × 500")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));

    fireEvent.doubleClick(box);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
  });

  it("reuses externalStream safely and preserves existing frame if Reselect is cancelled", async () => {
    const shared = makeDisplayStream();
    const nextDisplay = makeDisplayStream();
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("User cancelled", "NotAllowedError"))
      .mockResolvedValueOnce(nextDisplay.stream);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    const onClose = vi.fn();
    const { rerender } = render(
      <I18nProvider language="en">
        <RegionScreenshotDialog externalStream={shared.stream} onClose={onClose} onConfirm={vi.fn()} open />
      </I18nProvider>,
    );

    const preview = (await screen.findByAltText("Captured screen frame")) as HTMLImageElement;
    expect(preview.src).toBe("blob:screenshot-frame-1");
    expect(getDisplayMedia).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reselect screen" }));
    await waitFor(() => expect(getDisplayMedia).toHaveBeenCalledTimes(1));
    expect((screen.getByAltText("Captured screen frame") as HTMLImageElement).src).toBe("blob:screenshot-frame-1");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reselect screen" }));
    await waitFor(() =>
      expect((screen.getByAltText("Captured screen frame") as HTMLImageElement).src).toBe("blob:screenshot-frame-2"),
    );
    expect(nextDisplay.stop).toHaveBeenCalledOnce();
    expect(shared.stop).not.toHaveBeenCalled();

    rerender(
      <I18nProvider language="en">
        <RegionScreenshotDialog externalStream={shared.stream} onClose={onClose} onConfirm={vi.fn()} open={false} />
      </I18nProvider>,
    );
    expect(shared.stop).not.toHaveBeenCalled();
  });

  it("reports unsupported environment and recovers via Retry after permission denial", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
    const { rerender } = render(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={vi.fn()} onConfirm={vi.fn()} open />
      </I18nProvider>,
    );

    expect(
      await screen.findByText(
        "Screen capture is unavailable in this environment (HTTPS or desktop browser support may be required).",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

    const recovered = makeDisplayStream();
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"))
      .mockResolvedValueOnce(recovered.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    rerender(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={vi.fn()} onConfirm={vi.fn()} open={false} />
      </I18nProvider>,
    );
    rerender(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={vi.fn()} onConfirm={vi.fn()} open />
      </I18nProvider>,
    );

    expect(
      await screen.findByText(
        "No screen was selected or screen capture permission was denied. Retry and choose a screen or window.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByAltText("Captured screen frame")).toBeInTheDocument();
  });

  it("captures full screen directly in a fullscreen overlay without calling getDisplayMedia", async () => {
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
    const getDisplayMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    const captureScreen = vi.fn().mockResolvedValue(new Blob(["direct-png"], { type: "image/png" }));
    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      files: { captureScreen } as Partial<FilesPlatform> as FilesPlatform,
    } as ShinsekaiPlatform);

    const bounds = { height: 1080, width: 1920, x: 0, y: 0 };
    vi.spyOn(screenshotOverlayApi, "getDesktopCurrentMonitorBounds").mockResolvedValue(bounds);
    const setOverlay = vi.spyOn(screenshotOverlayApi, "setDesktopWindowScreenshotOverlay").mockResolvedValue(bounds);

    const onClose = vi.fn();
    const onConfirm = vi.fn<(file: File, meta: RegionScreenshotConfirmMeta) => void>();
    render(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={onClose} onConfirm={onConfirm} open />
      </I18nProvider>,
    );

    const dialog = await screen.findByRole("dialog", { name: "Region screenshot" });
    expect(dialog).toHaveClass("region-screenshot-overlay");

    const stage = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    expect(captureScreen).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).not.toHaveBeenCalled();
    expect(setOverlay).toHaveBeenCalledWith(true);
    mockSelectorBounds(stage);
    expect(stage).toHaveAttribute("data-fullscreen", "true");

    dispatchPointer(stage, "pointerdown", { button: 0, clientX: 200, clientY: 150, pointerId: 1 });
    dispatchPointer(stage, "pointermove", { clientX: 700, clientY: 400, pointerId: 1 });
    dispatchPointer(stage, "pointerup", { clientX: 700, clientY: 400, pointerId: 1 });
    expect(screen.getByText("960 × 540")).toBeInTheDocument();

    fireEvent.contextMenu(stage);
    expect(screen.getByRole("button", { name: "Use screenshot" })).toBeDisabled();

    fireEvent.contextMenu(stage);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Use screenshot" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(setOverlay).toHaveBeenLastCalledWith(false);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("restores the initial selection on pointercancel during move and resize", async () => {
    const shared = makeDisplayStream();
    render(
      <I18nProvider language="en">
        <RegionScreenshotDialog externalStream={shared.stream} onClose={vi.fn()} onConfirm={vi.fn()} open />
      </I18nProvider>,
    );

    const stage = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    mockSelectorBounds(stage);

    dispatchPointer(stage, "pointerdown", { button: 0, clientX: 300, clientY: 150, pointerId: 1 });
    dispatchPointer(stage, "pointermove", { clientX: 700, clientY: 350, pointerId: 1 });
    dispatchPointer(stage, "pointerup", { clientX: 700, clientY: 350, pointerId: 1 });

    const box = stage.querySelector(".screen-region-selector__box") as HTMLElement;
    expect(box.style.left).toBe("20%");
    expect(box.style.top).toBe("20%");
    expect(box.style.width).toBe("40%");
    expect(box.style.height).toBe("40%");

    dispatchPointer(box, "pointerdown", { button: 0, clientX: 400, clientY: 200, pointerId: 2 });
    dispatchPointer(box, "pointermove", { clientX: 500, clientY: 250, pointerId: 2 });
    expect(Number.parseFloat(box.style.left)).toBeCloseTo(30, 5);
    dispatchPointer(box, "pointercancel", { clientX: 500, clientY: 250, pointerId: 2 });
    expect(box.style.left).toBe("20%");
    expect(box.style.top).toBe("20%");
    expect(box.style.width).toBe("40%");
    expect(box.style.height).toBe("40%");

    const seHandle = stage.querySelector('[data-handle="se"]') as HTMLElement;
    dispatchPointer(seHandle, "pointerdown", { button: 0, clientX: 700, clientY: 350, pointerId: 3 });
    dispatchPointer(seHandle, "pointermove", { clientX: 800, clientY: 400, pointerId: 3 });
    expect(Number.parseFloat(box.style.width)).toBeCloseTo(50, 5);
    dispatchPointer(seHandle, "pointercancel", { clientX: 800, clientY: 400, pointerId: 3 });
    expect(box.style.left).toBe("20%");
    expect(box.style.top).toBe("20%");
    expect(box.style.width).toBe("40%");
    expect(box.style.height).toBe("40%");
  });

  it("calls getDisplayMedia synchronously inside Retry when direct capture is unavailable", async () => {
    const recovered = makeDisplayStream();
    const captureScreen = vi
      .fn()
      .mockRejectedValue(new PlatformRequestError("forbidden", 403, "screen_capture_local_only"));
    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      files: { captureScreen } as Partial<FilesPlatform> as FilesPlatform,
    } as ShinsekaiPlatform);
    const getDisplayMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"))
      .mockResolvedValueOnce(recovered.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });

    render(
      <I18nProvider language="en">
        <RegionScreenshotDialog onClose={vi.fn()} onConfirm={vi.fn()} open />
      </I18nProvider>,
    );

    expect(
      await screen.findByText(
        "No screen was selected or screen capture permission was denied. Retry and choose a screen or window.",
      ),
    ).toBeInTheDocument();
    expect(captureScreen).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(getDisplayMedia).toHaveBeenCalledTimes(2);
    expect(captureScreen).toHaveBeenCalledTimes(1);
    expect(await screen.findByAltText("Captured screen frame")).toBeInTheDocument();
  });
});
