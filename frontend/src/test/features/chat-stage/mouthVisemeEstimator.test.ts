import { describe, expect, it } from "vitest";
import { MouthVisemeSmoother, estimateMouthVisemes } from "../../../features/chat-stage/audio/mouthVisemeEstimator";
import {
  MOUTH_VISEME_KEYS,
  NEUTRAL_MOUTH_VISEMES,
  capMouthVisemes,
  smoothMouthVisemes,
  sumMouthVisemes,
  type MouthVisemes,
} from "../../../modules/character-visual";

const SAMPLE_RATE = 48000;
const BIN_COUNT = 256;

function makeSpectrum(peaksHz: number[]): Uint8Array {
  const bins = new Uint8Array(BIN_COUNT);
  const binHz = SAMPLE_RATE / (BIN_COUNT * 2);
  for (const hz of peaksHz) {
    const center = Math.round(hz / binHz);
    for (let offset = -1; offset <= 1; offset++) {
      const idx = center + offset;
      if (idx >= 0 && idx < BIN_COUNT) bins[idx] = Math.max(bins[idx], offset === 0 ? 240 : 140);
    }
  }
  return bins;
}

function dominant(visemes: MouthVisemes) {
  return MOUTH_VISEME_KEYS.reduce((best, key) => (visemes[key] > visemes[best] ? key : best), "aa");
}

describe("spectral mouth viseme estimator", () => {
  it.each([
    ["aa", [780, 1300]],
    ["ih", [300, 2350]],
    ["ou", [300, 780]],
    ["ee", [520, 2100]],
    ["oh", [520, 880]],
  ] as const)(
    "identifies canonical %s vowel formants and keeps total weight bounded to openness",
    (expected, peaks) => {
      const visemes = estimateMouthVisemes(makeSpectrum([...peaks]), SAMPLE_RATE, 0.8);
      expect(dominant(visemes)).toBe(expected);
      const total = visemes.aa + visemes.ih + visemes.ou + visemes.ee + visemes.oh;
      expect(total).toBeCloseTo(0.8, 5);
      expect(visemes[expected]).toBeGreaterThan(0.4);
    },
  );

  it("returns neutral on silence and falls back cleanly to aa on empty or out-of-band spectra", () => {
    const spectrum = makeSpectrum([780, 1300]);
    expect(estimateMouthVisemes(spectrum, SAMPLE_RATE, 0)).toEqual(NEUTRAL_MOUTH_VISEMES);
    expect(estimateMouthVisemes(spectrum, SAMPLE_RATE, Number.NaN)).toEqual(NEUTRAL_MOUTH_VISEMES);
    expect(estimateMouthVisemes(new Uint8Array(0), SAMPLE_RATE, 0.6)).toEqual({
      aa: 0.6,
      ih: 0,
      ou: 0,
      ee: 0,
      oh: 0,
    });
    expect(estimateMouthVisemes(new Uint8Array(BIN_COUNT), SAMPLE_RATE, 0.5)).toEqual({
      aa: 0.5,
      ih: 0,
      ou: 0,
      ee: 0,
      oh: 0,
    });
    expect(estimateMouthVisemes(spectrum, 0, 2)).toEqual({
      aa: 1,
      ih: 0,
      ou: 0,
      ee: 0,
      oh: 0,
    });
  });

  it("smooths vowel transitions with faster attack than release and caps total weight to openness", () => {
    const smoother = new MouthVisemeSmoother();
    const first = smoother.smooth({ aa: 1, ih: 0, ou: 0, ee: 0, oh: 0 });
    expect(first.aa).toBeCloseTo(0.55);
    const decay = smoother.smooth({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
    expect(decay.aa).toBeCloseTo(0.55 * 0.72);
    expect(smoother.reset()).toEqual(NEUTRAL_MOUTH_VISEMES);

    // Settling at { aa: 1 } and switching abruptly to { ih: 1 } must never overshoot total openness.
    for (let i = 0; i < 20; i++) smoother.smooth({ aa: 1, ih: 0, ou: 0, ee: 0, oh: 0 });
    const fullSwitch = smoother.smooth({ aa: 0, ih: 1, ou: 0, ee: 0, oh: 0 });
    expect(fullSwitch.aa).toBeGreaterThan(0);
    expect(fullSwitch.ih).toBeGreaterThan(0);
    expect(sumMouthVisemes(fullSwitch)).toBeCloseTo(1, 5);

    // Partial-openness vowel transitions stay capped to that openness and explicit maxOpenness.
    smoother.reset();
    for (let i = 0; i < 20; i++) smoother.smooth({ aa: 0.6, ih: 0, ou: 0, ee: 0, oh: 0 }, 0.6);
    const partialSwitch = smoother.smooth({ aa: 0, ih: 0.6, ou: 0, ee: 0, oh: 0 }, 0.6);
    expect(sumMouthVisemes(partialSwitch)).toBeCloseTo(0.6, 5);
    const dropSwitch = smoother.smooth({ aa: 0, ih: 0, ou: 0.35, ee: 0, oh: 0 }, 0.35);
    expect(sumMouthVisemes(dropSwitch)).toBeCloseTo(0.35, 5);

    // Second-stage MMD attack/release smoothing also caps the combined morph total to current openness.
    const mmdStep = smoothMouthVisemes(
      { aa: 0.8, ih: 0, ou: 0, ee: 0, oh: 0 },
      { aa: 0, ih: 0.8, ou: 0, ee: 0, oh: 0 },
      Math.min(1, 0.05 * 18),
      Math.min(1, 0.05 * 10),
      0.8,
    );
    expect(mmdStep.aa).toBeGreaterThan(0);
    expect(mmdStep.ih).toBeGreaterThan(0);
    expect(sumMouthVisemes(mmdStep)).toBeCloseTo(0.8, 5);
    expect(capMouthVisemes({ aa: 0.6, ih: 0.6, ou: 0, ee: 0, oh: 0 }, 0)).toEqual(NEUTRAL_MOUTH_VISEMES);
    expect(capMouthVisemes({ aa: 0.3, ih: 0.2, ou: 0, ee: 0, oh: 0 }, 0.8)).toEqual({
      aa: 0.3,
      ih: 0.2,
      ou: 0,
      ee: 0,
      oh: 0,
    });
  });
});
