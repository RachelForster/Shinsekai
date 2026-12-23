import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { VoiceAnalyser } from "../../../features/chat-stage/audio/voiceAnalyser";
import { NEUTRAL_MOUTH_VISEMES } from "../../../modules/character-visual";

let tick: FrameRequestCallback;
const disconnect = vi.fn();
const analyser = {
  fftSize: 256,
  getFloatTimeDomainData: (data: Float32Array) => data.fill(0.1),
};
const source = {
  connect: vi.fn(),
  disconnect,
  context: { state: "running", createAnalyser: () => analyser },
} as unknown as MediaElementAudioSourceNode;
beforeEach(() => {
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      tick = callback;
      return 1;
    }),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("routes only actual playing voice and clears during pause/buffering and stop", async () => {
  const listener = vi.fn();
  const driver = new VoiceAnalyser(listener);
  const audio = new Audio();
  Object.defineProperty(audio, "paused", { value: false });
  driver.start(audio, "Haru", source);
  await Promise.resolve();
  tick(0);
  expect(listener).toHaveBeenLastCalledWith("Haru", expect.any(Number));
  expect(listener.mock.lastCall![1]).toBeGreaterThan(0);
  audio.dispatchEvent(new Event("waiting"));
  tick(10);
  expect(listener).toHaveBeenLastCalledWith("Haru", 0);
  audio.dispatchEvent(new Event("playing"));
  tick(20);
  expect(listener.mock.lastCall![1]).toBeGreaterThan(0);
  driver.stop();
  expect(listener).toHaveBeenLastCalledWith("Haru", 0);
  expect(disconnect).toHaveBeenCalledWith(analyser);
  driver.stop();
});

it("does not create WebAudio for a voice without a character", () => {
  const listener = vi.fn();
  const driver = new VoiceAnalyser(listener);
  driver.start(new Audio(), "", source);
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  driver.stop();
});

it("estimates and clears spectral visemes when getByteFrequencyData is supported", async () => {
  const mouthListener = vi.fn();
  const visemeListener = vi.fn();
  const spectralAnalyser = {
    fftSize: 512,
    frequencyBinCount: 256,
    getFloatTimeDomainData: (data: Float32Array) => data.fill(0.1),
    getByteFrequencyData: (bins: Uint8Array) => {
      bins.fill(0);
      // 300 Hz and 2350 Hz at 48 kHz -> canonical /i/ ("ih")
      bins[3] = 240;
      bins[25] = 240;
    },
  };
  const spectralSource = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    context: { state: "running", sampleRate: 48000, createAnalyser: () => spectralAnalyser },
  } as unknown as MediaElementAudioSourceNode;
  const driver = new VoiceAnalyser(mouthListener, visemeListener);
  const audio = new Audio();
  Object.defineProperty(audio, "paused", { value: false });
  driver.start(audio, "Haru", spectralSource);
  await Promise.resolve();
  tick(0);
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", expect.objectContaining({ ih: expect.any(Number) }));
  expect(visemeListener.mock.lastCall![1].ih).toBeGreaterThan(visemeListener.mock.lastCall![1].aa);
  audio.dispatchEvent(new Event("waiting"));
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", NEUTRAL_MOUTH_VISEMES);
  driver.stop();
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", NEUTRAL_MOUTH_VISEMES);
});
