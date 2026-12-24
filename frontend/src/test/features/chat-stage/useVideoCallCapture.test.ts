/// <reference types="vitest/jsdom" />

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as perceptionRepo from "../../../entities/perception/repository";
import { useVideoCallCapture } from "../../../features/chat-stage/hooks/useVideoCallCapture";

function makeFakeStream(label = "front") {
  const stop = vi.fn();
  const track = {
    enabled: true,
    label,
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

describe("useVideoCallCapture lifecycle ordering and flip recovery", () => {
  let canvasCtxSpy: { mockRestore: () => void };
  let toDataUrlSpy: { mockRestore: () => void };
  let videoPauseSpy: { mockRestore: () => void };
  let videoPlaySpy: { mockRestore: () => void };
  let origMediaDevices: MediaDevices | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    canvasCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        getImageData: () => ({ data: new Uint8ClampedArray(64 * 36 * 4).fill(120) }),
      } as unknown as CanvasRenderingContext2D;
    });
    toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,QUJD");
    videoPauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    videoPlaySpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 640 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 480 });
  });

  afterEach(() => {
    canvasCtxSpy.mockRestore();
    toDataUrlSpy.mockRestore();
    videoPauseSpy.mockRestore();
    videoPlaySpy.mockRestore();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    vi.restoreAllMocks();
  });

  it("serializes activation true before hangup false even when activation resolves late", async () => {
    const cam = makeFakeStream("front");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(cam.stream) },
    });

    const deferredStart = createDeferred<{ accepted: boolean; ok: boolean }>();
    const payloads: Array<Record<string, unknown>> = [];
    vi.spyOn(perceptionRepo, "ingestPerception").mockImplementation(async (payload) => {
      payloads.push({ ...payload });
      if (payloads.length === 1) {
        return deferredStart.promise;
      }
      return { accepted: true, ok: true };
    });

    const { result } = renderHook(() => useVideoCallCapture({ captureIntervalSec: 1.0 }));
    await act(async () => {
      await result.current.startCall();
    });

    expect(payloads).toEqual([expect.objectContaining({ source: "video_call", videoCallActive: true })]);

    act(() => {
      result.current.stopCall();
    });

    // Deactivation must wait behind the in-flight activation POST rather than overtaking it.
    expect(payloads).toHaveLength(1);

    await act(async () => {
      deferredStart.resolve({ accepted: true, ok: true });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(payloads.map((entry) => entry.videoCallActive)).toEqual([true, false]);
  });

  it("re-arms restored stream onended and recaptures after failed camera flip", async () => {
    const frontInitial = makeFakeStream("front-initial");
    const frontRestored = makeFakeStream("front-restored");
    let userCalls = 0;

    const getUserMedia = vi.fn().mockImplementation(async (constraints: MediaStreamConstraints) => {
      const video = constraints.video as MediaTrackConstraints;
      const facing = video?.facingMode as { exact?: string; ideal?: string } | undefined;
      if (facing?.exact === "environment" || facing?.ideal === "environment") {
        throw new DOMException("Rear camera busy", "NotReadableError");
      }
      userCalls += 1;
      return userCalls === 1 ? frontInitial.stream : frontRestored.stream;
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const ingestSpy = vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });
    const onError = vi.fn();
    const { result } = renderHook(() => useVideoCallCapture({ captureIntervalSec: 1.0, onError }));

    await act(async () => {
      await result.current.startCall();
      await Promise.resolve();
    });

    const callsBeforeFlip = ingestSpy.mock.calls.length;
    await act(async () => {
      await result.current.flipCamera();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onError).toHaveBeenCalledWith("chat.videoCall.errorCameraBusy");
    expect(result.current.active).toBe(true);
    expect(result.current.facingMode).toBe("user");
    expect(frontRestored.track.onended).toEqual(expect.any(Function));
    expect(ingestSpy.mock.calls.length).toBeGreaterThan(callsBeforeFlip);

    await act(async () => {
      frontRestored.track.onended?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.active).toBe(false);
    expect(ingestSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "video_call", videoCallActive: false }),
    );
  });
});
