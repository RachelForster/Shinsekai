import { VoiceAnalyser, type MouthListener, type VisemeListener } from "./voiceAnalyser";
import { StageAudioMixer } from "./stageAudioMixer";
import { VoiceChannel, type VoiceBoundaryListener, type VoicePlaybackSignalListener } from "./voiceChannel";
import { VoicePrefetchPool } from "./voicePrefetchPool";

export type { VoicePlaybackSignal, VoicePlaybackState } from "../../../shared/platform/voicePlayback";
export type { VoicePlaybackSignalListener } from "./voiceChannel";
export type SoundPlayerLockListener = (locked: boolean) => void;

type AudioFactory = (url: string, cors: boolean) => HTMLAudioElement;

function clampVolume(value: number) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
}

function canMixStageAsset(url: string) {
  try {
    const asset = new URL(url, window.location.href);
    const localBridge = asset.pathname === "/api/media" && /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(asset.hostname);
    return (
      asset.origin === window.location.origin || asset.protocol === "data:" || asset.protocol === "blob:" || localBridge
    );
  } catch {
    return false;
  }
}

function createStageAudio(url: string, cors: boolean) {
  const audio = new Audio();
  if (cors) audio.crossOrigin = "anonymous";
  audio.src = url;
  return audio;
}

function isAutoplayBlock(error: unknown) {
  return error instanceof DOMException
    ? error.name === "NotAllowedError"
    : typeof error === "object" &&
        error !== null &&
        "name" in error &&
        (error as { name?: unknown }).name === "NotAllowedError";
}

function stopAudio(audio: HTMLAudioElement | null | undefined) {
  if (!audio) {
    return;
  }
  audio.pause();
  try {
    audio.currentTime = 0;
  } catch {
    // Some WebViews reject seeks before metadata has loaded.
  }
}

export class SoundPlayer {
  private readonly createAudio: AudioFactory;
  private readonly mixer = new StageAudioMixer();
  private readonly mixable = new WeakSet<HTMLAudioElement>();
  private readonly voice: VoiceChannel;
  private bgm: HTMLAudioElement | null = null;
  private bgmUrl = "";
  private effectVolume = 1;
  private readonly effectPlayers = new Set<HTMLAudioElement>();
  private readonly effectPlayersByUrl = new Map<string, HTMLAudioElement>();
  private readonly listeners = new Set<SoundPlayerLockListener>();
  private locked = false;
  private readonly loopPlayers = new Map<string, HTMLAudioElement>();
  private readonly loopKeys = new Map<string, string>();
  private readonly ambientAudioKeys = new Map<string, string>();

  constructor(
    createAudio: AudioFactory = createStageAudio,
    onMouth?: MouthListener,
    onVoiceBoundary?: VoiceBoundaryListener,
    private readonly voicePool = new VoicePrefetchPool(),
    onVisemes?: VisemeListener,
  ) {
    this.createAudio = createAudio;
    this.voice = new VoiceChannel(
      {
        createVoiceAudio: (url) => this.createChannelAudio(url, true),
        mixSource: (audio) => this.mixer.source(audio),
        releaseAudio: (audio, stop) => (stop ? this.releaseAudio(audio) : this.mixer.release(audio)),
        requestPlay: (audio, onStarted, onFailed) => this.requestPlay(audio, onStarted, onFailed),
      },
      voicePool,
      onMouth ? new VoiceAnalyser(onMouth, onVisemes) : null,
      onMouth,
      onVoiceBoundary,
    );
  }

  subscribeLock(listener: SoundPlayerLockListener) {
    this.listeners.add(listener);
    listener(this.locked);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeVoiceSignal(listener: VoicePlaybackSignalListener) {
    return this.voice.subscribe(listener);
  }

  setBgm(url: string, volume = 1) {
    const nextUrl = url.trim();
    if (!nextUrl) {
      this.releaseAudio(this.bgm);
      this.bgm = null;
      this.bgmUrl = "";
      return;
    }
    if (this.bgm && this.bgmUrl === nextUrl) {
      this.bgm.volume = clampVolume(volume);
      if (this.bgm.paused) {
        this.requestPlay(this.bgm);
      }
      return;
    }
    this.releaseAudio(this.bgm);
    const audio = this.createChannelAudio(nextUrl);
    audio.loop = true;
    audio.preload = "auto";
    audio.volume = clampVolume(volume);
    this.bgm = audio;
    this.bgmUrl = nextUrl;
    this.requestPlay(audio);
  }

  setBgmVolume(volume: number) {
    if (this.bgm) {
      this.bgm.volume = clampVolume(volume);
    }
  }

  setEffectVolume(volume: number) {
    this.effectVolume = clampVolume(volume);
    for (const audio of [...this.effectPlayers, ...this.loopPlayers.values()]) {
      audio.volume = this.effectVolume;
    }
  }

  playVoice(playbackId: string, url: string, volume = 1, characterName = "") {
    const nextUrl = url.trim();
    if (!nextUrl) {
      return;
    }
    this.voice.play(playbackId, nextUrl, clampVolume(volume), characterName);
  }

  /** Downloads a clip that will be played soon; see [VoicePrefetchPool]. */
  /** How far the playing voice has got, for a playback meter; null while no voice plays. */
  voiceProgress(): { currentTime: number; duration: number } | null {
    return this.voice.progress();
  }

  prefetchVoice(url: string) {
    this.voicePool.prefetch(url);
  }

  /** Stops the voice (one clip by its id, or all); each clip stopped reports `interrupted`. */
  stopVoice(playbackId = "") {
    this.voice.stop(playbackId);
  }

  setVoicePaused(paused: boolean) {
    this.voice.setPaused(paused);
  }

  playEffect(url: string) {
    const nextUrl = url.trim();
    if (!nextUrl) {
      return;
    }
    // One asset can only have one live one-shot instance: repeated labels or
    // aliases must not stack a second playback on top of the first.
    if (this.effectPlayersByUrl.has(nextUrl)) {
      return;
    }
    const audio = this.createChannelAudio(nextUrl);
    audio.preload = "auto";
    audio.volume = this.effectVolume;
    this.effectPlayers.add(audio);
    this.effectPlayersByUrl.set(nextUrl, audio);
    const release = () => {
      this.effectPlayers.delete(audio);
      if (this.effectPlayersByUrl.get(nextUrl) === audio) {
        this.effectPlayersByUrl.delete(nextUrl);
      }
      this.mixer.release(audio);
    };
    audio.onended = release;
    audio.onerror = release;
    this.requestPlay(audio);
  }

  startLoopEffect(key: string, url: string) {
    const nextKey = key.trim();
    const nextUrl = url.trim();
    if (!nextKey || !nextUrl) {
      return;
    }
    const previousUrl = this.loopKeys.get(nextKey);
    this.loopKeys.set(nextKey, nextUrl);
    // The same asset is already looping under another key or alias. Keep the
    // running instance instead of restarting it or stacking a second copy.
    if (this.loopPlayers.has(nextUrl)) {
      return;
    }
    if (previousUrl && previousUrl !== nextUrl) {
      this.releaseLoopUrl(previousUrl);
    }
    const audio = this.createChannelAudio(nextUrl);
    audio.loop = true;
    audio.preload = "auto";
    audio.volume = this.effectVolume;
    this.loopPlayers.set(nextUrl, audio);
    this.requestPlay(audio);
  }

  stopLoopEffect(key: string) {
    const nextKey = key.trim();
    const url = this.loopKeys.get(nextKey);
    if (!url) {
      return;
    }
    this.releaseLoopUrl(url);
  }

  stopAllLoopEffects() {
    for (const audio of this.loopPlayers.values()) {
      this.releaseAudio(audio);
    }
    this.loopPlayers.clear();
    this.loopKeys.clear();
    this.ambientAudioKeys.clear();
  }

  /**
   * Keep looping audio in sync with persistent ambient effects.
   *
   * Ambient audio is a projected state rather than a one-shot command, so the
   * same asset is never restarted while the effect stays on screen.
   */
  setAmbientAudio(entries: Array<{ key: string; url: string }>) {
    const next = new Map(entries.filter((entry) => entry.key && entry.url).map((entry) => [entry.key, entry.url]));
    for (const [key, url] of [...this.ambientAudioKeys]) {
      if (next.get(key) === url) {
        continue;
      }
      this.ambientAudioKeys.delete(key);
      const stillUsed = [...next.values()].includes(url) || [...this.ambientAudioKeys.values()].includes(url);
      if (!stillUsed) {
        this.stopLoopEffect(key);
      }
    }
    for (const [key, url] of next) {
      if (this.ambientAudioKeys.get(key) === url) {
        continue;
      }
      this.startLoopEffect(key, url);
      this.ambientAudioKeys.set(key, url);
    }
  }

  private releaseLoopUrl(url: string) {
    const audio = this.loopPlayers.get(url);
    if (audio) {
      this.releaseAudio(audio);
      this.loopPlayers.delete(url);
    }
    for (const [key, loopUrl] of this.loopKeys) {
      if (loopUrl === url) {
        this.loopKeys.delete(key);
      }
    }
  }

  stopAll() {
    this.releaseAudio(this.bgm);
    this.bgm = null;
    this.bgmUrl = "";
    this.stopVoice();
    for (const audio of this.effectPlayers) {
      this.releaseAudio(audio);
    }
    this.effectPlayers.clear();
    this.effectPlayersByUrl.clear();
    this.stopAllLoopEffects();
  }

  recordAudio() {
    const recording = this.mixer.startRecording();
    for (const audio of [this.bgm, this.voice.audio, ...this.effectPlayers, ...this.loopPlayers.values()]) {
      this.routeRecordingAudio(audio);
    }
    return recording;
  }

  async unlock() {
    const active = [this.bgm, this.voice.playableAudio, ...this.effectPlayers, ...this.loopPlayers.values()].filter(
      (audio): audio is HTMLAudioElement => Boolean(audio?.paused),
    );
    const results = await Promise.allSettled(
      active.map(async (audio) => {
        await this.play(audio);
        this.voice.unlocked(audio);
      }),
    );
    this.setLocked(results.some((result) => result.status === "rejected" && isAutoplayBlock(result.reason)));
  }

  dispose() {
    // Going away is not a stop the backend asked for: another renderer may take the voice over.
    this.voice.unsubscribeAll();
    this.stopAll();
    this.voicePool.clear();
    this.mixer.dispose();
    this.listeners.clear();
  }

  private requestPlay(audio: HTMLAudioElement, onStarted?: () => void, onFailed?: (error: unknown) => void) {
    void this.play(audio)
      .then(() => {
        this.setLocked(false);
        onStarted?.();
      })
      .catch((error) => {
        if (isAutoplayBlock(error)) {
          this.setLocked(true);
          return;
        }
        onFailed?.(error);
      });
  }

  private play(audio: HTMLAudioElement) {
    try {
      if (this.mixer.recording) this.routeRecordingAudio(audio);
      return Promise.resolve(audio.play());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private createChannelAudio(url: string, voice = false) {
    const cors = voice || canMixStageAsset(url);
    const audio = this.createAudio(url, cors);
    if (cors) this.mixable.add(audio);
    return audio;
  }

  private routeRecordingAudio(audio: HTMLAudioElement | undefined | null) {
    if (audio && this.mixable.has(audio)) this.mixer.source(audio);
  }

  private releaseAudio(audio: HTMLAudioElement | undefined | null) {
    stopAudio(audio);
    this.mixer.release(audio);
  }

  private setLocked(locked: boolean) {
    if (this.locked === locked) {
      return;
    }
    this.locked = locked;
    for (const listener of this.listeners) {
      listener(locked);
    }
  }
}
