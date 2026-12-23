import { NEUTRAL_MOUTH_VISEMES, type MouthVisemes } from "../../../modules/character-visual";
import { MouthVisemeSmoother, estimateMouthVisemes } from "./mouthVisemeEstimator";

export type MouthListener = (characterName: string, value: number) => void;
export type VisemeListener = (characterName: string, visemes: MouthVisemes) => void;

/** Only voice passes through this analyser. Silence/transport stalls remove the drive. */
export class VoiceAnalyser {
  private frame = 0;
  private generation = 0;
  private stopCurrent: (() => void) | null = null;

  constructor(
    private readonly listener: MouthListener,
    private readonly visemeListener?: VisemeListener,
  ) {}

  start(audio: HTMLAudioElement, characterName: string, source?: MediaElementAudioSourceNode) {
    this.stop();
    if (!characterName || !source) return;
    const generation = ++this.generation;
    try {
      const context = source.context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const canReadSpectrum = Boolean(this.visemeListener && typeof analyser.getByteFrequencyData === "function");
      const spectrum = canReadSpectrum ? new Uint8Array(analyser.frequencyBinCount || analyser.fftSize / 2) : null;
      const visemeSmoother = canReadSpectrum ? new MouthVisemeSmoother() : null;
      let smooth = 0;
      let stalled = false;
      const clearVisemes = () => {
        if (!this.visemeListener) return;
        this.visemeListener(characterName, visemeSmoother ? visemeSmoother.reset() : { ...NEUTRAL_MOUTH_VISEMES });
      };
      const reset = () => {
        stalled = true;
        smooth = 0;
        this.listener(characterName, 0);
        clearVisemes();
      };
      const resume = () => {
        stalled = false;
      };
      for (const type of ["pause", "waiting", "stalled", "ended", "error"]) audio.addEventListener(type, reset);
      audio.addEventListener("playing", resume);
      this.stopCurrent = () => {
        for (const type of ["pause", "waiting", "stalled", "ended", "error"]) audio.removeEventListener(type, reset);
        audio.removeEventListener("playing", resume);
        source.disconnect(analyser);
        this.listener(characterName, 0);
        clearVisemes();
      };
      const tick = () => {
        if (generation !== this.generation) return;
        if (!stalled && !audio.paused && !audio.ended && context.state === "running") {
          analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
          const target = Math.min(1, Math.max(0, (rms - 0.01) * 8)) * audio.volume;
          smooth += (target - smooth) * (target > smooth ? 0.65 : 0.25);
          this.listener(characterName, smooth);
          if (spectrum && visemeSmoother && this.visemeListener) {
            analyser.getByteFrequencyData(spectrum);
            const raw = estimateMouthVisemes(spectrum, context.sampleRate || 48000, smooth);
            this.visemeListener(characterName, visemeSmoother.smooth(raw, smooth));
          }
        } else {
          smooth = 0;
          this.listener(characterName, 0);
          clearVisemes();
        }
        this.frame = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Unsupported WebAudio must not break normal voice playback.
      this.stop();
    }
  }

  stop() {
    ++this.generation;
    cancelAnimationFrame(this.frame);
    this.stopCurrent?.();
    this.stopCurrent = null;
  }
}
