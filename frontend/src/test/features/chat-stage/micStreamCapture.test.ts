import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canCaptureClientMicrophone,
  createMicStreamCapture,
  getMicCaptureUnavailableReason,
  PCM_CHUNK_SAMPLES,
  PcmChunkAccumulator,
  resampleFloat32ToInt16,
  TARGET_SAMPLE_RATE,
} from "../../../features/chat-stage/audio/micStreamCapture";

describe("micStreamCapture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("resamples Float32 audio to 16kHz Int16 and clamps bounds", () => {
    expect(resampleFloat32ToInt16(new Float32Array(0), 48000)).toHaveLength(0);
    expect(resampleFloat32ToInt16(new Float32Array([0.5]), 0)).toHaveLength(0);

    const direct = resampleFloat32ToInt16(
      new Float32Array([-1.5, -1, 0, 1, 1.5]),
      TARGET_SAMPLE_RATE,
      TARGET_SAMPLE_RATE,
    );
    expect(Array.from(direct)).toEqual([-32768, -32768, 0, 32767, 32767]);

    const source48k = new Float32Array(480);
    source48k.fill(0.5);
    const downsampled = resampleFloat32ToInt16(source48k, 48000, TARGET_SAMPLE_RATE);
    expect(downsampled).toHaveLength(160);
    expect(downsampled[0]).toBe(Math.round(0.5 * 32767));
  });

  it("accumulates exact 100ms chunks and flushes remainder synchronously", () => {
    const accumulator = new PcmChunkAccumulator(PCM_CHUNK_SAMPLES);
    const chunks: ArrayBuffer[] = [];

    accumulator.push(new Int16Array(1000).fill(7), (buf) => chunks.push(buf));
    expect(chunks).toHaveLength(0);

    accumulator.push(new Int16Array(1000).fill(9), (buf) => chunks.push(buf));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.byteLength).toBe(PCM_CHUNK_SAMPLES * 2);

    accumulator.flush((buf) => chunks.push(buf));
    expect(chunks).toHaveLength(2);
    expect(chunks[1]?.byteLength).toBe(400 * 2);
    expect(new Int16Array(chunks[1]!)[0]).toBe(9);

    accumulator.flush((buf) => chunks.push(buf));
    expect(chunks).toHaveLength(2);

    accumulator.push(new Int16Array(100), (buf) => chunks.push(buf));
    accumulator.clear();
    accumulator.flush((buf) => chunks.push(buf));
    expect(chunks).toHaveLength(2);
  });

  it("reports HTTPS and capability availability accurately", () => {
    vi.stubGlobal("isSecureContext", false);
    expect(getMicCaptureUnavailableReason()).toBe("https");
    expect(canCaptureClientMicrophone()).toBe(false);

    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {});
    expect(getMicCaptureUnavailableReason()).toBe("unsupported");

    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: vi.fn() },
    });
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    expect(getMicCaptureUnavailableReason()).toBe("unsupported");

    vi.stubGlobal("AudioContext", vi.fn());
    expect(getMicCaptureUnavailableReason()).toBeNull();
    expect(canCaptureClientMicrophone()).toBe(true);
  });

  it("captures AudioWorklet PCM blocks, supports muting/flushing, and cleans up on track end", async () => {
    const trackListeners = new Map<string, Set<EventListener>>();
    const track = {
      addEventListener: vi.fn((name: string, fn: EventListener) => {
        const set = trackListeners.get(name) ?? new Set<EventListener>();
        set.add(fn);
        trackListeners.set(name, set);
      }),
      removeEventListener: vi.fn((name: string, fn: EventListener) => {
        trackListeners.get(name)?.delete(fn);
      }),
      stop: vi.fn(),
    } as unknown as MediaStreamTrack;

    const sourceNode = { connect: vi.fn(), disconnect: vi.fn() };
    const gainNode = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
    const closeSpy = vi.fn(() => Promise.resolve());
    const addModuleSpy = vi.fn(() => Promise.resolve());

    class FakeAudioContext {
      audioWorklet = { addModule: addModuleSpy };
      destination = {};
      sampleRate = 16000;
      state = "running";
      close = closeSpy;
      createGain = vi.fn(() => gainNode);
      createMediaStreamSource = vi.fn(() => sourceNode);
      resume = vi.fn(() => Promise.resolve());
    }

    interface FakeWorkletRef {
      port: { onmessage: ((event: MessageEvent<Float32Array>) => void) | null };
    }
    let workletInstance: FakeWorkletRef | undefined;
    class FakeAudioWorkletNode {
      connect = vi.fn();
      disconnect = vi.fn();
      port = { onmessage: null as ((event: MessageEvent<Float32Array>) => void) | null };
      constructor() {
        workletInstance = this;
      }
    }

    const createObjectURL = vi.fn(() => "blob:mic-worklet");
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getAudioTracks: () => [track] })),
      },
    });

    const received: ArrayBuffer[] = [];
    const onEnded = vi.fn();
    const capture = await createMicStreamCapture({
      initialMuted: true,
      onChunk: (buf) => received.push(buf),
      onEnded,
    });

    expect(gainNode.gain.value).toBe(0);
    expect(addModuleSpy).toHaveBeenCalledWith("blob:mic-worklet");

    // Muted blocks are dropped
    workletInstance?.port.onmessage?.({ data: new Float32Array(1600).fill(0.25) } as MessageEvent<Float32Array>);
    expect(received).toHaveLength(0);

    // Unmuted blocks emit full 1600-sample chunks and flush tail synchronously
    capture.setMuted(false);
    workletInstance?.port.onmessage?.({ data: new Float32Array(2000).fill(0.25) } as MessageEvent<Float32Array>);
    expect(received).toHaveLength(1);
    expect(received[0]?.byteLength).toBe(3200);

    capture.flush();
    expect(received).toHaveLength(2);
    expect(received[1]?.byteLength).toBe(800);

    // Track end triggers onEnded and cleanup once
    for (const listener of trackListeners.get("ended") ?? []) {
      listener(new Event("ended"));
    }
    capture.stop();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mic-worklet");
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to ScriptProcessorNode when AudioWorkletNode is unavailable", async () => {
    const track = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      stop: vi.fn(),
    } as unknown as MediaStreamTrack;

    const sourceNode = { connect: vi.fn(), disconnect: vi.fn() };
    const gainNode = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
    const scriptNode = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      onaudioprocess: null as
        | ((event: { inputBuffer: { getChannelData: (idx: number) => Float32Array } }) => void)
        | null,
    };

    class FakeAudioContext {
      destination = {};
      sampleRate = 16000;
      state = "suspended";
      close = vi.fn(() => Promise.resolve());
      createGain = vi.fn(() => gainNode);
      createMediaStreamSource = vi.fn(() => sourceNode);
      createScriptProcessor = vi.fn(() => scriptNode);
      resume = vi.fn(() => Promise.resolve());
    }

    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", undefined);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getAudioTracks: () => [track] })),
      },
    });

    const received: ArrayBuffer[] = [];
    const capture = await createMicStreamCapture({
      onChunk: (buf) => received.push(buf),
    });

    scriptNode.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(1600).fill(-0.5) },
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.byteLength).toBe(3200);

    capture.stop();
    expect(scriptNode.onaudioprocess).toBeNull();
    expect(track.stop).toHaveBeenCalledOnce();
  });
});
