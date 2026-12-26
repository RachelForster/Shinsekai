import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { VoiceAnalyser } from "../../../features/chat-stage/audio/voiceAnalyser";
import { NEUTRAL_MOUTH_VISEMES, sumMouthVisemes } from "../../../modules/character-visual";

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
  let vowel: "ih" | "aa" = "ih";
  const spectralAnalyser = {
    fftSize: 512,
    frequencyBinCount: 256,
    getFloatTimeDomainData: (data: Float32Array) => data.fill(0.1),
    getByteFrequencyData: (bins: Uint8Array) => {
      bins.fill(0);
      if (vowel === "ih") {
        // 300 Hz and 2350 Hz at 48 kHz -> canonical /i/ ("ih")
        bins[3] = 240;
        bins[25] = 240;
      } else {
        // 780 Hz and 1300 Hz at 48 kHz -> canonical /a/ ("aa")
        bins[8] = 240;
        bins[14] = 240;
      }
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
  for (let i = 0; i < 10; i++) tick(i * 16);
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", expect.objectContaining({ ih: expect.any(Number) }));
  expect(visemeListener.mock.lastCall![1].ih).toBeGreaterThan(visemeListener.mock.lastCall![1].aa);
  vowel = "aa";
  tick(160);
  const openness = mouthListener.mock.lastCall![1] as number;
  const switched = visemeListener.mock.lastCall![1];
  expect(sumMouthVisemes(switched)).toBeLessThanOrEqual(openness + 1e-6);
  audio.dispatchEvent(new Event("waiting"));
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", NEUTRAL_MOUTH_VISEMES);
  driver.stop();
  expect(visemeListener).toHaveBeenLastCalledWith("Haru", NEUTRAL_MOUTH_VISEMES);
});

it("lifts quiet TTS voice energy into a visible range while keeping silence and muted playback at zero", async () => {
  const listener = vi.fn();
  let amplitude = 0.005;
  const levelAnalyser = {
    fftSize: 512,
    getFloatTimeDomainData: (data: Float32Array) => data.fill(amplitude),
  };
  const levelSource = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    context: { state: "running", createAnalyser: () => levelAnalyser },
  } as unknown as MediaElementAudioSourceNode;
  const driver = new VoiceAnalyser(listener);
  const audio = new Audio();
  Object.defineProperty(audio, "paused", { value: false });
  driver.start(audio, "Haru", levelSource);
  await Promise.resolve();

  // Silence below noise floor stays strictly zero.
  tick(0);
  expect(listener).toHaveBeenLastCalledWith("Haru", 0);

  // Quiet speech (rms ~ 0.025) produces clearly visible mouth opening (> 0.2).
  amplitude = 0.025;
  for (let i = 1; i <= 8; i++) tick(i * 16);
  const quietOpening = listener.mock.lastCall![1] as number;
  expect(quietOpening).toBeGreaterThan(0.2);
  expect(quietOpening).toBeLessThan(0.5);

  // Muted playback suppresses mouth opening back to zero.
  audio.muted = true;
  for (let i = 9; i <= 40; i++) tick(i * 16);
  expect(listener.mock.lastCall![1]).toBeLessThan(0.01);
  driver.stop();
});
