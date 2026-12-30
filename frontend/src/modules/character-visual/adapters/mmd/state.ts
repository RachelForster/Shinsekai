import { defaultCamera, parseCamera, type ModelCamera } from "../../modelCamera";
import type { MouthVisemeKey } from "../../mouthVisemes";
export { defaultCamera };
export type MmdCameraState = ModelCamera;

export interface MmdState {
  morphs: Record<string, number>;
  mouthMorph: string;
  blinkMorph: string;
  camera: MmdCameraState;
  motion?: string;
}

export interface MmdMorphControl {
  name: string;
  englishName: string;
  category: number;
}

export interface MmdControls {
  morphs: MmdMorphControl[];
}

export const neutralState = (mouthMorph = "", blinkMorph = ""): MmdState => ({
  morphs: {},
  mouthMorph,
  blinkMorph,
  camera: defaultCamera(),
});

export function parseState(value: unknown): MmdState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid MMD state");
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input)
      .filter((key) => key !== "camera" && key !== "motion")
      .sort()
      .join() !== "blinkMorph,morphs,mouthMorph"
  )
    throw new Error("MMD state requires morphs, mouthMorph and blinkMorph");
  if (!input.morphs || typeof input.morphs !== "object" || Array.isArray(input.morphs))
    throw new Error("Invalid MMD morphs");
  const morphs: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [name, weight] of Object.entries(input.morphs)) {
    if (
      !name ||
      name.length > 200 ||
      typeof weight !== "number" ||
      !Number.isFinite(weight) ||
      weight < 0 ||
      weight > 1
    )
      throw new Error("MMD morph weights must be between 0 and 1");
    morphs[name] = weight;
  }
  if (Object.keys(morphs).length > 512) throw new Error("Too many MMD morphs");
  if (typeof input.mouthMorph !== "string" || typeof input.blinkMorph !== "string")
    throw new Error("Invalid MMD mouth/blink morph");
  const result: MmdState = {
    morphs,
    mouthMorph: input.mouthMorph,
    blinkMorph: input.blinkMorph,
    camera: parseCamera(input.camera),
  };
  if (input.motion !== undefined && typeof input.motion !== "string") throw new Error("Invalid MMD motion path");
  if (input.motion) {
    const motion = input.motion as string;
    if (
      /[:?#%\\\x00-\x1f]/.test(motion) ||
      motion.split("/").some((part) => !part || part === "." || part === "..") ||
      !/\.(vpd|vmd)$/i.test(motion)
    )
      throw new Error("Invalid MMD motion path");
    result.motion = motion;
  }
  return result;
}

export function validateControls(state: MmdState, controls: MmdControls) {
  const known = new Set(controls.morphs.map((item) => item.name));
  for (const name of Object.keys(state.morphs)) if (!known.has(name)) throw new Error(`Unknown MMD morph: ${name}`);
  for (const name of [state.mouthMorph, state.blinkMorph])
    if (name && !known.has(name)) throw new Error(`Unknown MMD mouth/blink morph: ${name}`);
}

/** PMX category is an MMD convention; names are only a fallback for custom exports. */
export function detectBindings(morphs: MmdMorphControl[]): Pick<MmdState, "mouthMorph" | "blinkMorph"> {
  const find = (names: string[], category: number) =>
    morphs.find((item) =>
      names.some((name) => item.name.toLowerCase() === name || item.englishName.toLowerCase() === name),
    )?.name ??
    morphs.find((item) => item.category === category)?.name ??
    "";
  return {
    mouthMorph: find(["あ", "口開", "mouth open", "a", "aa"], 3),
    blinkMorph: find(["まばたき", "瞬き", "blink", "eye close"], 2),
  };
}

/** Match standard Japanese/English 5-vowel PMX morphs without aliasing two vowels onto one morph. */
export function detectVisemeBindings(morphs: MmdMorphControl[]): Partial<Record<MouthVisemeKey, string>> {
  const used = new Set<string>();
  const pick = (names: string[], fallbackCategory?: number) => {
    const matched =
      morphs.find(
        (item) =>
          !used.has(item.name) &&
          names.some((name) => item.name.toLowerCase() === name || item.englishName.toLowerCase() === name),
      )?.name ??
      (fallbackCategory !== undefined
        ? morphs.find((item) => !used.has(item.name) && item.category === fallbackCategory)?.name
        : undefined);
    if (matched) used.add(matched);
    return matched;
  };
  const bindings: Partial<Record<MouthVisemeKey, string>> = {};
  const entries: Array<[MouthVisemeKey, string | undefined]> = [
    ["aa", pick(["あ", "口開", "mouth open", "a", "aa"], 3)],
    ["ih", pick(["い", "i", "ih"])],
    ["ou", pick(["う", "u", "ou"])],
    ["ee", pick(["え", "e", "ee"])],
    ["oh", pick(["お", "o", "oh"])],
  ];
  for (const [key, morphName] of entries) {
    if (morphName) bindings[key] = morphName;
  }
  return bindings;
}
