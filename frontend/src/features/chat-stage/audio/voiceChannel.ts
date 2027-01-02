import type { VoicePlaybackSignal } from "../../../shared/platform/voicePlayback";
import type { MouthListener, VoiceAnalyser } from "./voiceAnalyser";
import type { VoicePrefetchPool } from "./voicePrefetchPool";

export type VoicePlaybackSignalListener = (signal: VoicePlaybackSignal) => void;
export type VoiceBoundaryListener = (characterName: string, state: "started" | "finished") => void;

/** What the voice channel borrows from the stage's audio: element creation, autoplay and mixing. */
export interface VoiceChannelHost {
  createVoiceAudio(url: string): HTMLAudioElement;
  requestPlay(audio: HTMLAudioElement, onStarted?: () => void, onFailed?: (error: unknown) => void): void;
  mixSource(audio: HTMLAudioElement): MediaElementAudioSourceNode | undefined;
  /** Takes the element out of the mix; `stop` also halts it and rewinds it. */
  releaseAudio(audio: HTMLAudioElement, stop: boolean): void;
}

function voiceRequestUrl(url: string, playbackId: string) {
  if (playbackId) {
    try {
      const request = new URL(url, window.location.href);
      if (["http:", "https:"].includes(request.protocol) && request.pathname === "/api/media") {
        // TTS reuses disk slots; each playback must bypass earlier cached bytes.
        request.searchParams.set("playbackId", playbackId);
        return request.toString();
      }
    } catch {
      // Leave invalid URLs to the audio element's normal failure handling.
    }
  }
  return url;
}

type QueuedVoice = { playbackId: string; url: string; volume: number; characterName: string };
type ActiveVoice = QueuedVoice & { audio: HTMLAudioElement; started: boolean };

/**
 * The dialog voice: one clip at a time, the rest queued in order.
 *
 * Every clip it takes on ends exactly once: `finished` or `failed` when it plays out, `interrupted`
 * when it is stopped (also while still queued). A stop drops the voice-driven mouth at once.
 */
export class VoiceChannel {
  private current: ActiveVoice | null = null;
  private paused = false;
  private readonly queue: QueuedVoice[] = [];
  private readonly listeners = new Set<VoicePlaybackSignalListener>();

  constructor(
    private readonly host: VoiceChannelHost,
    private readonly pool: VoicePrefetchPool,
    private readonly analyser: VoiceAnalyser | null,
    private readonly onMouth?: MouthListener,
    private readonly onBoundary?: VoiceBoundaryListener,
  ) {}

  subscribe(listener: VoicePlaybackSignalListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Stops listening without reporting anything more (the stage is going away). */
  unsubscribeAll() {
    this.listeners.clear();
  }

  get audio(): HTMLAudioElement | undefined {
    return this.current?.audio;
  }

  /** The playing clip's element unless the user paused the voice. */
  get playableAudio(): HTMLAudioElement | undefined {
    return this.paused ? undefined : this.current?.audio;
  }

  play(playbackId: string, url: string, volume: number, characterName: string) {
    const voice = { playbackId: playbackId.trim(), url, volume, characterName };
    if (this.current) {
      this.queue.push(voice);
      return;
    }
    this.start(voice);
  }

  progress(): { currentTime: number; duration: number } | null {
    const audio = this.current?.started ? this.current.audio : null;
    return audio ? { currentTime: audio.currentTime, duration: audio.duration } : null;
  }

  stop(playbackId = "") {
    const targetId = playbackId.trim();
    if (targetId && this.current?.playbackId !== targetId) {
      const queuedIndex = this.queue.findIndex((voice) => voice.playbackId === targetId);
      if (queuedIndex >= 0) {
        const [dropped] = this.queue.splice(queuedIndex, 1);
        this.emit(dropped.playbackId, "interrupted");
      }
      return;
    }
    const dropped = this.queue.splice(0);
    const voice = this.current;
    this.current = null;
    this.analyser?.stop();
    if (voice) {
      this.host.releaseAudio(voice.audio, true);
      this.pool.release(voice.audio.src);
      // The mouth and the speech level it drives fall back now, also when nothing analysed this clip.
      if (voice.characterName) this.onMouth?.(voice.characterName, 0);
      this.emit(voice.playbackId, "interrupted");
    }
    for (const queued of dropped) this.emit(queued.playbackId, "interrupted");
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    const voice = this.current;
    if (!voice) return;
    if (paused) {
      voice.audio.pause();
      this.analyser?.stop();
      return;
    }
    this.host.requestPlay(
      voice.audio,
      () => {
        if (this.paused) {
          voice.audio.pause();
          return;
        }
        if (voice.started) this.analyse(voice);
        else this.markStarted(voice);
      },
      (error) => this.finish(voice, "failed", String(error)),
    );
  }

  /** The clip's element played after the user unlocked audio. */
  unlocked(audio: HTMLAudioElement) {
    if (this.current?.audio === audio) this.markStarted(this.current);
  }

  private start(voice: QueuedVoice) {
    const pooled = this.pool.take(voice.url);
    const audio = this.host.createVoiceAudio(pooled ?? voiceRequestUrl(voice.url, voice.playbackId));
    audio.preload = "auto";
    audio.volume = voice.volume;
    const active: ActiveVoice = { ...voice, audio, started: false };
    this.current = active;
    audio.onended = () => this.finish(active, "finished");
    audio.onerror = () => this.finish(active, "failed", "audio playback failed");
    if (this.paused) return;
    this.host.requestPlay(
      audio,
      () => {
        if (this.paused) {
          audio.pause();
          return;
        }
        this.markStarted(active);
      },
      (error) => this.finish(active, "failed", String(error)),
    );
  }

  private analyse(voice: ActiveVoice) {
    if (this.analyser && voice.characterName) {
      this.analyser.start(voice.audio, voice.characterName, this.host.mixSource(voice.audio));
    }
  }

  private markStarted(voice: ActiveVoice) {
    if (this.current !== voice || voice.started) return;
    voice.started = true;
    this.analyse(voice);
    this.onBoundary?.(voice.characterName, "started");
    this.emit(voice.playbackId, "started");
  }

  private finish(voice: ActiveVoice, state: "finished" | "failed", error = "") {
    if (this.current !== voice) return;
    this.current = null;
    this.analyser?.stop();
    this.host.releaseAudio(voice.audio, false);
    this.pool.release(voice.audio.src);
    if (state === "finished") this.onBoundary?.(voice.characterName, "finished");
    this.emit(voice.playbackId, state, error);
    const next = this.queue.shift();
    if (next) this.start(next);
  }

  private emit(playbackId: string, state: VoicePlaybackSignal["state"], error = "") {
    if (!playbackId) return;
    const signal = (
      state === "failed" && error ? { error, playbackId, state } : { playbackId, state }
    ) as VoicePlaybackSignal;
    for (const listener of this.listeners) listener(signal);
  }
}
