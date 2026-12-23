import { NEUTRAL_MOUTH_VISEMES, type MouthVisemes } from "../../../modules/character-visual";

function bandEnergy(bins: Uint8Array, binHz: number, minHz: number, maxHz: number): number {
  const start = Math.max(0, Math.round(minHz / binHz));
  const end = Math.min(bins.length - 1, Math.max(start, Math.round(maxHz / binHz) - 1));
  if (start >= bins.length || end < start) return 0;
  let sum = 0;
  let peak = 0;
  for (let i = start; i <= end; i++) {
    const normalized = bins[i] / 255;
    const energy = normalized * normalized;
    sum += energy;
    if (energy > peak) peak = energy;
  }
  const mean = sum / (end - start + 1);
  // Weight peak energy so narrow F1 bands and wider F2 bands stay comparable.
  return peak * 0.75 + mean * 0.25;
}

/**
 * Estimate 5-vowel viseme weights (`aa / ih / ou / ee / oh`) from live FFT bins using canonical
 * F1/F2 speech formant bands. Total active weight tracks `openness` so blended morphs never stack
 * beyond a natural jaw opening.
 */
export function estimateMouthVisemes(bins: Uint8Array, sampleRate: number, openness: number): MouthVisemes {
  if (!Number.isFinite(openness) || openness <= 0.01) return { ...NEUTRAL_MOUTH_VISEMES };
  const clampedOpen = Math.max(0, Math.min(1, openness));
  if (!bins.length || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { aa: clampedOpen, ih: 0, ou: 0, ee: 0, oh: 0 };
  }
  const binHz = sampleRate / (bins.length * 2);
  // Canonical vowel formant bands:
  // b1: 180-400 Hz (close F1: /i/, /u/)
  // b2: 400-650 Hz (mid F1: /e/, /o/)
  // b3: 650-1050 Hz (open F1: /a/, back F2: /u/, /o/)
  // b4: 1050-1650 Hz (central F2: /a/)
  // b5: 1650-3400 Hz (front F2: /e/, /i/)
  const e1 = bandEnergy(bins, binHz, 180, 420);
  const e2 = bandEnergy(bins, binHz, 420, 680);
  const e3 = bandEnergy(bins, binHz, 680, 1080);
  const e4 = bandEnergy(bins, binHz, 1080, 1650);
  const e5 = bandEnergy(bins, binHz, 1650, 3400);
  const total = e1 + e2 + e3 + e4 + e5;
  if (total <= 1e-6) return { aa: clampedOpen, ih: 0, ou: 0, ee: 0, oh: 0 };

  const b1 = e1 / total;
  const b2 = e2 / total;
  const b3 = e3 / total;
  const b4 = e4 / total;
  const b5 = e5 / total;

  const frontSuppression = Math.max(0, 1 - 1.8 * b5);
  const raw = {
    aa: Math.max(0, b3 * b4 + 0.35 * b3 * frontSuppression + 0.2 * b4 * Math.max(0, 1 - b1 - b5)),
    ih: Math.max(0, b1 * b5 + 0.3 * b5 * Math.max(0, 1 - b2 - b3)),
    ou: Math.max(0, b1 * (0.55 + 0.45 * b3) * frontSuppression),
    ee: Math.max(0, 1.4 * b2 * b5),
    oh: Math.max(0, b2 * (0.55 + 0.45 * b3) * frontSuppression),
  };

  const sharp = {
    aa: raw.aa ** 1.8,
    ih: raw.ih ** 1.8,
    ou: raw.ou ** 1.8,
    ee: raw.ee ** 1.8,
    oh: raw.oh ** 1.8,
  };
  const sum = sharp.aa + sharp.ih + sharp.ou + sharp.ee + sharp.oh;
  if (sum <= 1e-9) return { aa: clampedOpen, ih: 0, ou: 0, ee: 0, oh: 0 };
  const scale = clampedOpen / sum;
  return {
    aa: sharp.aa * scale,
    ih: sharp.ih * scale,
    ou: sharp.ou * scale,
    ee: sharp.ee * scale,
    oh: sharp.oh * scale,
  };
}

export class MouthVisemeSmoother {
  private current: MouthVisemes = { ...NEUTRAL_MOUTH_VISEMES };

  reset(): MouthVisemes {
    this.current = { ...NEUTRAL_MOUTH_VISEMES };
    return { ...this.current };
  }

  smooth(target: MouthVisemes): MouthVisemes {
    const step = (prev: number, next: number) => prev + (next - prev) * (next > prev ? 0.55 : 0.28);
    this.current = {
      aa: step(this.current.aa, target.aa),
      ih: step(this.current.ih, target.ih),
      ou: step(this.current.ou, target.ou),
      ee: step(this.current.ee, target.ee),
      oh: step(this.current.oh, target.oh),
    };
    return { ...this.current };
  }
}
