export const TARGET_SAMPLE_RATE = 16000;
export const PCM_CHUNK_SAMPLES = 1600;

export type MicCaptureUnavailableReason = "https" | "unsupported" | null;

export interface MicStreamCapture {
  flush(): void;
  setMuted(muted: boolean): void;
  stop(): void;
}

export interface CreateMicStreamCaptureOptions {
  initialMuted?: boolean;
  onChunk: (buffer: ArrayBuffer) => void;
  onEnded?: () => void;
}

type AudioContextConstructor = typeof AudioContext;

const MIC_WORKLET_PROCESSOR_NAME = "shinsekai-mic-capture-processor";
const MIC_WORKLET_SOURCE = `
class ShinsekaiMicCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length > 0) {
      this.port.postMessage(new Float32Array(channel));
    }
    return true;
  }
}
registerProcessor("${MIC_WORKLET_PROCESSOR_NAME}", ShinsekaiMicCaptureProcessor);
`;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof globalThis === "undefined") {
    return null;
  }
  const candidate = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextConstructor };
  return candidate.AudioContext ?? candidate.webkitAudioContext ?? null;
}

export function getMicCaptureUnavailableReason(): MicCaptureUnavailableReason {
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return "https";
  }
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") {
    return "unsupported";
  }
  if (!getAudioContextConstructor()) {
    return "unsupported";
  }
  return null;
}

export function canCaptureClientMicrophone(): boolean {
  return getMicCaptureUnavailableReason() === null;
}

function floatToInt16Sample(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  const scaled = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  return Math.max(-32768, Math.min(32767, scaled));
}

class Float32ToInt16Resampler {
  private pos = 0;
  private tail = new Float32Array(0);

  constructor(
    private readonly inputSampleRate: number,
    private readonly targetSampleRate: number = TARGET_SAMPLE_RATE,
  ) {}

  process(input: Float32Array): Int16Array {
    if (input.length === 0 || this.inputSampleRate <= 0 || this.targetSampleRate <= 0) {
      return new Int16Array(0);
    }
    if (this.inputSampleRate === this.targetSampleRate) {
      const output = new Int16Array(input.length);
      for (let i = 0; i < input.length; i += 1) {
        output[i] = floatToInt16Sample(input[i]);
      }
      return output;
    }

    const ratio = this.inputSampleRate / this.targetSampleRate;
    const buffer = this.tail.length > 0 ? this.concat(this.tail, input) : input;
    const maxEstimate = Math.ceil((buffer.length - this.pos) / ratio);
    const out: number[] = maxEstimate > 0 ? [] : [];

    while (Math.floor(this.pos) + 1 < buffer.length) {
      const idx = Math.floor(this.pos);
      const frac = this.pos - idx;
      const sample = buffer[idx] + (buffer[idx + 1] - buffer[idx]) * frac;
      out.push(floatToInt16Sample(sample));
      this.pos += ratio;
    }

    const consumed = Math.floor(this.pos);
    if (consumed >= buffer.length) {
      this.tail = new Float32Array(0);
      this.pos -= buffer.length;
    } else {
      this.tail = buffer.slice(consumed);
      this.pos -= consumed;
    }
    return Int16Array.from(out);
  }

  reset(): void {
    this.pos = 0;
    this.tail = new Float32Array(0);
  }

  private concat(a: Float32Array, b: Float32Array): Float32Array {
    const merged = new Float32Array(a.length + b.length);
    merged.set(a, 0);
    merged.set(b, a.length);
    return merged;
  }
}

export function resampleFloat32ToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = TARGET_SAMPLE_RATE,
): Int16Array {
  return new Float32ToInt16Resampler(inputSampleRate, targetSampleRate).process(input);
}

export class PcmChunkAccumulator {
  private pending = new Int16Array(0);

  constructor(private readonly chunkSamples: number = PCM_CHUNK_SAMPLES) {}

  push(samples: Int16Array, onChunk: (buffer: ArrayBuffer) => void): void {
    if (samples.length === 0) {
      return;
    }
    const merged = new Int16Array(this.pending.length + samples.length);
    merged.set(this.pending, 0);
    merged.set(samples, this.pending.length);

    let offset = 0;
    while (offset + this.chunkSamples <= merged.length) {
      const slice = merged.slice(offset, offset + this.chunkSamples);
      onChunk(slice.buffer);
      offset += this.chunkSamples;
    }
    this.pending = offset < merged.length ? merged.slice(offset) : new Int16Array(0);
  }

  flush(onChunk: (buffer: ArrayBuffer) => void): void {
    if (this.pending.length === 0) {
      return;
    }
    const remainder = this.pending;
    this.pending = new Int16Array(0);
    onChunk(remainder.slice().buffer);
  }

  clear(): void {
    this.pending = new Int16Array(0);
  }
}

export async function createMicStreamCapture(options: CreateMicStreamCaptureOptions): Promise<MicStreamCapture> {
  const reason = getMicCaptureUnavailableReason();
  if (reason !== null) {
    throw new Error(reason === "https" ? "Microphone requires HTTPS" : "Microphone capture unsupported");
  }
  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) {
    throw new Error("AudioContext unavailable");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      autoGainControl: true,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
    },
  });

  const audioContext = new AudioContextCtor();
  let stopped = false;
  let muted = Boolean(options.initialMuted);
  const resampler = new Float32ToInt16Resampler(audioContext.sampleRate, TARGET_SAMPLE_RATE);
  const accumulator = new PcmChunkAccumulator(PCM_CHUNK_SAMPLES);

  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let workletUrl: string | null = null;

  const source = audioContext.createMediaStreamSource(stream);
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;

  const handleFloatBlock = (samples: Float32Array) => {
    if (stopped || muted || samples.length === 0) {
      return;
    }
    const int16 = resampler.process(samples);
    accumulator.push(int16, options.onChunk);
  };

  let tracks: MediaStreamTrack[] = [];
  const handleTrackEnded = () => {
    if (stopped) {
      return;
    }
    stop();
    options.onEnded?.();
  };

  const stop = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    accumulator.clear();
    resampler.reset();
    for (const track of tracks) {
      track.removeEventListener("ended", handleTrackEnded);
      try {
        track.stop();
      } catch {
        // ignore track cleanup failures
      }
    }
    tracks = [];
    if (workletNode) {
      workletNode.port.onmessage = null;
      try {
        workletNode.disconnect();
      } catch {
        // ignore
      }
      workletNode = null;
    }
    if (scriptNode) {
      scriptNode.onaudioprocess = null;
      try {
        scriptNode.disconnect();
      } catch {
        // ignore
      }
      scriptNode = null;
    }
    try {
      source.disconnect();
    } catch {
      // ignore
    }
    try {
      silentGain.disconnect();
    } catch {
      // ignore
    }
    if (workletUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(workletUrl);
      workletUrl = null;
    }
    void audioContext.close().catch(() => undefined);
  };

  try {
    tracks = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks() : [];
    for (const track of tracks) {
      track.addEventListener("ended", handleTrackEnded);
    }

    if (audioContext.state === "suspended") {
      await audioContext.resume().catch(() => undefined);
    }

    const canUseWorklet =
      typeof AudioWorkletNode !== "undefined" &&
      Boolean(audioContext.audioWorklet?.addModule) &&
      typeof Blob !== "undefined" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if (canUseWorklet) {
      try {
        workletUrl = URL.createObjectURL(new Blob([MIC_WORKLET_SOURCE], { type: "application/javascript" }));
        await audioContext.audioWorklet.addModule(workletUrl);
        if (stopped) {
          return { flush: () => undefined, setMuted: () => undefined, stop };
        }
        workletNode = new AudioWorkletNode(audioContext, MIC_WORKLET_PROCESSOR_NAME);
        workletNode.port.onmessage = (event: MessageEvent<unknown>) => {
          if (event.data instanceof Float32Array) {
            handleFloatBlock(event.data);
          } else if (ArrayBuffer.isView(event.data)) {
            handleFloatBlock(new Float32Array(event.data.buffer, event.data.byteOffset, event.data.byteLength / 4));
          }
        };
        source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(audioContext.destination);
      } catch {
        if (workletNode) {
          workletNode.port.onmessage = null;
          workletNode.disconnect();
          workletNode = null;
        }
        if (workletUrl && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(workletUrl);
          workletUrl = null;
        }
      }
    }

    if (!workletNode) {
      if (typeof audioContext.createScriptProcessor !== "function") {
        throw new Error("Neither AudioWorkletNode nor ScriptProcessorNode is available");
      }
      scriptNode = audioContext.createScriptProcessor(4096, 1, 1);
      scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
        const channel = event.inputBuffer.getChannelData(0);
        handleFloatBlock(channel);
      };
      source.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(audioContext.destination);
    }
  } catch (error) {
    stop();
    throw error;
  }

  return {
    flush() {
      if (!stopped) {
        accumulator.flush(options.onChunk);
      }
    },
    setMuted(nextMuted: boolean) {
      if (stopped) {
        return;
      }
      if (nextMuted && !muted) {
        accumulator.clear();
        resampler.reset();
      }
      muted = nextMuted;
    },
    stop,
  };
}
