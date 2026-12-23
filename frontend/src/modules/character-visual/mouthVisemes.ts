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

export function hasActiveVisemes(visemes: Readonly<MouthVisemes>): boolean {
  return visemes.aa > 0.001 || visemes.ih > 0.001 || visemes.ou > 0.001 || visemes.ee > 0.001 || visemes.oh > 0.001;
}
