/// <reference types="vitest/jsdom" />

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as perceptionRepo from "../../../entities/perception/repository";
import { describeShareSurface } from "../../../features/chat-stage/hooks/shareSurface";
import { useScreenShareCapture } from "../../../features/chat-stage/hooks/useScreenShareCapture";

function fakeTrack(settings: Record<string, unknown>, label = "") {
  return {
    enabled: true,
    getSettings: () => settings,
    label,
    muted: false,
    onended: null,
    readyState: "live",
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
}

function stubScreen(track: MediaStreamTrack, audioTracks: MediaStreamTrack[] = []) {
  const original = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const getDisplayMedia = vi.fn().mockResolvedValue({
    getAudioTracks: () => audioTracks,
    getTracks: () => [track, ...audioTracks],
    getVideoTracks: () => [track],
  });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1920);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(1080);
  const pixels = new Uint8ClampedArray(64 * 36 * 4).fill(128);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,YQ==");
  return () => {
    if (original) Object.defineProperty(navigator, "mediaDevices", original);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  };
}

describe("screen share privacy", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("describes the shared surface and reads a window id only from a Chromium window label", () => {
    expect(describeShareSurface(fakeTrack({ displaySurface: "window" }, "window:132112:0"))).toEqual({
      shareSurface: "window",
      shareWindowHandle: 132112,
    });
    expect(describeShareSurface(fakeTrack({ displaySurface: "window" }, "Notes - Untitled"))).toEqual({
      shareSurface: "window",
    });
    expect(describeShareSurface(fakeTrack({ displaySurface: "monitor" }, "window:5:0"))).toEqual({
      shareSurface: "monitor",
    });
    expect(describeShareSurface(fakeTrack({ displaySurface: "application" }))).toEqual({ shareSurface: "unknown" });
    expect(describeShareSurface(fakeTrack({}))).toEqual({ shareSurface: "unknown" });
    expect(describeShareSurface(undefined)).toEqual({ shareSurface: "unknown" });
  });

  it("sends the share description with every frame but not with the stop message", async () => {
    const restore = stubScreen(fakeTrack({ displaySurface: "window" }, "window:4242:0"));
    const ingest = vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });
    const { result, unmount } = renderHook(() => useScreenShareCapture({ captureIntervalSec: 1 }));
    try {
      await act(async () => {
        await result.current.startSharing();
      });
      expect(ingest).toHaveBeenCalledWith(
        expect.objectContaining({
          imageBase64: "YQ==",
          screenShareActive: true,
          shareSurface: "window",
          shareWindowHandle: 4242,
        }),
      );
      await act(async () => {
        result.current.stopSharing();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(ingest).toHaveBeenLastCalledWith({ screenShareActive: false, source: "screen_share" });
    } finally {
      unmount();
      restore();
    }
  });

  it("pauses capture: tracks go dark, the backend is told, and nothing else is sent until resume", async () => {
    const video = fakeTrack({ displaySurface: "monitor" });
    const audio = fakeTrack({});
    const restore = stubScreen(video, [audio]);
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        close = vi.fn().mockResolvedValue(undefined);
        resume = vi.fn().mockResolvedValue(undefined);
        createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
        createAnalyser = () => ({
          fftSize: 2048,
          getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.1),
        });
      },
    );
    const ingest = vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const sentSince = (index: number) => ingest.mock.calls.slice(index).map(([input]) => input);
    const { result, unmount } = renderHook(() =>
      useScreenShareCapture({ captureIntervalSec: 1, captureRequestSeq: 0, ocrEnabled: true, ocrIntervalSec: 0.5 }),
    );
    try {
      await act(async () => {
        await result.current.startSharing();
      });
      expect(ingest).toHaveBeenCalledWith(expect.objectContaining({ imageBase64: "YQ==", shareSurface: "monitor" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(240);
      });
      expect(ingest).toHaveBeenCalledWith(expect.objectContaining({ screenPlaybackAudio: expect.any(String) }));

      await act(async () => {
        result.current.setCapturePaused(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.capturePaused).toBe(true);
      expect(video.enabled).toBe(false);
      expect(audio.enabled).toBe(false);
      expect(ingest).toHaveBeenLastCalledWith({
        capturePaused: true,
        screenShareActive: true,
        shareSurface: "monitor",
        source: "screen_share",
      });

      const callsWhilePaused = ingest.mock.calls.length;
      for (let step = 1; step <= 5; step += 1) {
        clock.mockReturnValue(step * 10_000);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
      }
      expect(ingest.mock.calls.length).toBe(callsWhilePaused);

      await act(async () => {
        result.current.setCapturePaused(false);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(video.enabled).toBe(true);
      expect(ingest).toHaveBeenLastCalledWith(expect.objectContaining({ capturePaused: false }));
      const resumedAt = ingest.mock.calls.length;
      clock.mockReturnValue(80_000);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(sentSince(resumedAt)).toContainEqual(expect.objectContaining({ imageBase64: "YQ==" }));

      await act(async () => {
        result.current.setCapturePaused(true);
        result.current.stopSharing();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.capturePaused).toBe(false);
      expect(ingest).toHaveBeenLastCalledWith({ screenShareActive: false, source: "screen_share" });
    } finally {
      unmount();
      restore();
    }
  });
});
