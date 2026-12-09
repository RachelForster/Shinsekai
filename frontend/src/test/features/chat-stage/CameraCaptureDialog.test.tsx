/// <reference types="vitest/jsdom" />

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CameraCaptureDialog } from "../../../features/chat-stage/components/CameraCaptureDialog";
import { I18nProvider } from "../../../shared/i18n";

function makeFakeStream(facingMode: "user" | "environment" = "user") {
  const stop = vi.fn();
  const track = {
    getSettings: () => ({ facingMode }),
    onended: null as null | (() => void),
    readyState: "live",
    stop,
  };
  return {
    stop,
    stream: {
      getAudioTracks: () => [],
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
    track,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function renderDialog(props: Partial<Parameters<typeof CameraCaptureDialog>[0]> = {}) {
  return render(
    <I18nProvider language="en">
      <CameraCaptureDialog initialFacingMode="user" onClose={vi.fn()} onConfirm={vi.fn()} open={true} {...props} />
    </I18nProvider>,
  );
}

describe("CameraCaptureDialog", () => {
  let origMediaDevices: MediaDevices | undefined;
  let origCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let origRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;
  let urlCounter = 0;

  beforeEach(() => {
    urlCounter = 0;
    origMediaDevices = navigator.mediaDevices;
    origCreateObjectUrl = URL.createObjectURL;
    origRevokeObjectUrl = URL.revokeObjectURL;

    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => `blob:photo-${++urlCounter}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["jpeg"], { type: "image/jpeg" })),
    );
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1280 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 720 });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    vi.restoreAllMocks();
  });

  it("opens live mirrored preview, captures photo, supports retake, confirms JPEG File, and stops stream on close", async () => {
    const cam = makeFakeStream("user");
    const getUserMedia = vi.fn().mockResolvedValue(cam.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const { rerender } = renderDialog({ onClose, onConfirm });

    const video = (await screen.findByLabelText("Your camera preview")) as HTMLVideoElement;
    expect(video).toHaveAttribute("data-mirrored", "true");
    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    const previewImg = await screen.findByAltText("Captured photo preview");
    expect(previewImg).toHaveAttribute("src", "blob:photo-1");

    // Retake revokes previous object URL and returns to live stream
    fireEvent.click(screen.getByRole("button", { name: "Retake" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());

    // Capture again and confirm
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByAltText("Captured photo preview");
    fireEvent.click(screen.getByRole("button", { name: "Use photo" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    const file = onConfirm.mock.calls[0]?.[0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe("image/jpeg");
    expect(file.name).toMatch(/^photo-.*\.jpg$/);

    // Closing dialog stops owned stream and revokes latest preview URL
    rerender(
      <I18nProvider language="en">
        <CameraCaptureDialog initialFacingMode="user" onClose={onClose} onConfirm={onConfirm} open={false} />
      </I18nProvider>,
    );
    expect(cam.stop).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-2");
  });

  it("stops old tracks before flipping camera and restores previous lens if flip fails", async () => {
    const frontInitial = makeFakeStream("user");
    const rearCam = makeFakeStream("environment");
    const frontRestored = makeFakeStream("user");
    let frontCalls = 0;

    const getUserMedia = vi.fn().mockImplementation(async (constraints: MediaStreamConstraints) => {
      const video = constraints.video as MediaTrackConstraints;
      const facing = video?.facingMode as { exact?: string; ideal?: string } | undefined;
      if (facing?.exact === "environment" || facing?.ideal === "environment") {
        // Verify old front stream was already stopped before acquiring rear camera
        expect(frontInitial.stop).toHaveBeenCalled();
        if (frontCalls === 1) {
          return rearCam.stream;
        }
        throw new DOMException("Rear camera busy", "NotReadableError");
      }
      frontCalls += 1;
      return frontCalls === 1 ? frontInitial.stream : frontRestored.stream;
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    renderDialog();
    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());

    // Flip to rear camera
    fireEvent.click(screen.getByRole("button", { name: "Switch camera" }));
    await waitFor(() => expect(screen.getByLabelText("Your camera preview")).toHaveAttribute("data-mirrored", "false"));
    expect(screen.getByText("Back camera")).toBeInTheDocument();

    // Flip back to front camera succeeds, then simulate failed flip from front->rear
    frontCalls = 2;
    const initial2 = makeFakeStream("user");
    const restoreFront = makeFakeStream("user");
    getUserMedia.mockReset();
    getUserMedia.mockImplementation(async (constraints: MediaStreamConstraints) => {
      const video = constraints.video as MediaTrackConstraints;
      const facing = video?.facingMode as { exact?: string; ideal?: string } | undefined;
      if (facing?.exact === "user" || facing?.ideal === "user") {
        if (rearCam.stop.mock.calls.length > 0 && initial2.stop.mock.calls.length === 0) {
          return initial2.stream;
        }
        return restoreFront.stream;
      }
      throw new DOMException("Rear camera busy", "NotReadableError");
    });

    fireEvent.click(screen.getByRole("button", { name: "Switch camera" }));
    await waitFor(() => expect(screen.getByLabelText("Your camera preview")).toHaveAttribute("data-mirrored", "true"));

    fireEvent.click(screen.getByRole("button", { name: "Switch camera" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("The camera is busy in another app or could not be opened."),
    );
    expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled();
  });

  it("displays localized camera error and recovers when Retry succeeds", async () => {
    const cam = makeFakeStream("environment");
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))
      .mockResolvedValueOnce(cam.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    renderDialog({ initialFacingMode: "environment" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera permission denied. Allow camera access in your system or browser settings.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());
    expect(screen.getByLabelText("Your camera preview")).toHaveAttribute("data-mirrored", "false");
  });

  it("stops late-resolving stream immediately if closed before getUserMedia settles", async () => {
    const deferred = createDeferred<MediaStream>();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockReturnValue(deferred.promise) },
    });

    const { rerender } = renderDialog();
    expect(screen.getByText("Opening camera…")).toBeInTheDocument();

    rerender(
      <I18nProvider language="en">
        <CameraCaptureDialog initialFacingMode="user" onClose={vi.fn()} onConfirm={vi.fn()} open={false} />
      </I18nProvider>,
    );

    const late = makeFakeStream("user");
    await act(async () => {
      deferred.resolve(late.stream);
      await Promise.resolve();
    });
    expect(late.stop).toHaveBeenCalledOnce();
  });

  it("reuses active video call externalStream without calling getUserMedia or stopping it on close", async () => {
    const ext = makeFakeStream("user");
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    const onFlipExternalCamera = vi.fn();

    const { rerender } = renderDialog({
      externalActive: true,
      externalCameraEnabled: true,
      externalFacingMode: "user",
      externalStream: ext.stream,
      onFlipExternalCamera,
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());
    expect(getUserMedia).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Switch camera" }));
    expect(onFlipExternalCamera).toHaveBeenCalledOnce();

    // When external video call camera is muted/off, surface hint instead of opening a second hardware stream
    rerender(
      <I18nProvider language="en">
        <CameraCaptureDialog
          externalActive={true}
          externalCameraEnabled={false}
          externalFacingMode="user"
          externalStream={ext.stream}
          initialFacingMode="user"
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          open={true}
        />
      </I18nProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Your camera is paused");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();

    // Closing dialog must never stop external video call stream tracks
    rerender(
      <I18nProvider language="en">
        <CameraCaptureDialog
          externalActive={true}
          externalCameraEnabled={false}
          externalFacingMode="user"
          externalStream={ext.stream}
          initialFacingMode="user"
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          open={false}
        />
      </I18nProvider>,
    );
    expect(ext.stop).not.toHaveBeenCalled();
  });

  it("enables paused external call camera from Retry when onEnableExternalCamera is provided", async () => {
    const ext = makeFakeStream("user");
    const onEnableExternalCamera = vi.fn();

    const { rerender } = renderDialog({
      externalActive: true,
      externalCameraEnabled: false,
      externalFacingMode: "user",
      externalStream: ext.stream,
      onEnableExternalCamera,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Your camera is paused");
    const retryButton = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryButton);
    expect(onEnableExternalCamera).toHaveBeenCalledOnce();

    rerender(
      <I18nProvider language="en">
        <CameraCaptureDialog
          externalActive={true}
          externalCameraEnabled={true}
          externalFacingMode="user"
          externalStream={ext.stream}
          initialFacingMode="user"
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          onEnableExternalCamera={onEnableExternalCamera}
          open={true}
        />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());
  });
});
