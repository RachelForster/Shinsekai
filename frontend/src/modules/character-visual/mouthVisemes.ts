/** Normalized 5-vowel viseme weights in [0, 1], driven by live speech audio. */
export interface MouthVisemes {
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
}

export const MOUTH_VISEME_KEYS = ["aa", "ih", "ou", "ee", "oh"] as const;
export type MouthVisemeKey = (typeof MOUTH_VISEME_KEYS)[number];

export const NEUTRAL_MOUTH_VISEMES: Readonly<MouthVisemes> = Object.freeze({
  aa: 0,
  ih: 0,
  ou: 0,
  ee: 0,
  oh: 0,
});

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function clampMouthVisemes(input: MouthVisemes): MouthVisemes {
  return {
    aa: clampUnit(input.aa),
    ih: clampUnit(input.ih),
    ou: clampUnit(input.ou),
    ee: clampUnit(input.ee),
    oh: clampUnit(input.oh),
  };
}

export function sumMouthVisemes(visemes: Readonly<MouthVisemes>): number {
  return visemes.aa + visemes.ih + visemes.ou + visemes.ee + visemes.oh;
}

export function capMouthVisemes(visemes: Readonly<MouthVisemes>, maxTotal: number): MouthVisemes {
  const limit = clampUnit(maxTotal);
  const clamped = clampMouthVisemes(visemes);
  if (limit <= 0) return { ...NEUTRAL_MOUTH_VISEMES };
  const total = sumMouthVisemes(clamped);
  if (total <= limit || total <= 0) return clamped;
  const scale = limit / total;
  return {
    aa: clamped.aa * scale,
    ih: clamped.ih * scale,
    ou: clamped.ou * scale,
    ee: clamped.ee * scale,
    oh: clamped.oh * scale,
  };
}

/** Smooth 5-vowel visemes with asymmetric attack/release while keeping total weight within the smoothed envelope. */
export function smoothMouthVisemes(
  current: Readonly<MouthVisemes>,
  target: Readonly<MouthVisemes>,
  attack: number,
  release: number,
  maxOpenness = 1,
): MouthVisemes {
  const step = (prev: number, next: number) => prev + (next - prev) * (next > prev ? attack : release);
  const prevTotal = clampUnit(sumMouthVisemes(current));
  const targetTotal = clampUnit(sumMouthVisemes(target));
  const limit = Math.min(clampUnit(maxOpenness), step(prevTotal, targetTotal));
  return capMouthVisemes(
    {
      aa: step(current.aa, target.aa),
      ih: step(current.ih, target.ih),
      ou: step(current.ou, target.ou),
      ee: step(current.ee, target.ee),
      oh: step(current.oh, target.oh),
    },
    limit,
  );
}

export function hasActiveVisemes(visemes: Readonly<MouthVisemes>): boolean {
  return visemes.aa > 0.001 || visemes.ih > 0.001 || visemes.ou > 0.001 || visemes.ee > 0.001 || visemes.oh > 0.001;
}
