import type { SuggestedAvatarState } from "../../contracts";
import { neutralState, type L2DControls, type L2DState } from "./state";

const CUBISM_EMOTION_RECIPES: ReadonlyArray<{
  tagKey: string;
  targets: ReadonlyArray<readonly [string, number]>;
}> = [
  {
    tagKey: "happy",
    targets: [
      ["ParamMouthForm", 1],
      ["ParamEyeLSmile", 1],
      ["ParamEyeRSmile", 1],
      ["ParamBrowLY", 0.35],
      ["ParamBrowRY", 0.35],
      ["ParamCheek", 0.4],
    ],
  },
  {
    tagKey: "angry",
    targets: [
      ["ParamBrowLY", -0.7],
      ["ParamBrowRY", -0.7],
      ["ParamBrowLAngle", -0.8],
      ["ParamBrowRAngle", -0.8],
      ["ParamMouthForm", -0.6],
    ],
  },
  {
    tagKey: "sad",
    targets: [
      ["ParamBrowLY", -0.5],
      ["ParamBrowRY", -0.5],
      ["ParamBrowLAngle", 0.7],
      ["ParamBrowRAngle", 0.7],
      ["ParamMouthForm", -0.5],
    ],
  },
  {
    tagKey: "surprised",
    targets: [
      ["ParamBrowLY", 0.8],
      ["ParamBrowRY", 0.8],
      ["ParamEyeLOpen", 1.2],
      ["ParamEyeROpen", 1.2],
      ["ParamMouthOpenY", 0.45],
    ],
  },
  {
    tagKey: "shy",
    targets: [
      ["ParamCheek", 1],
      ["ParamMouthForm", 0.4],
      ["ParamBrowLY", -0.25],
      ["ParamBrowRY", -0.25],
    ],
  },
];

/**
 * Synthesize standard Cubism emotion presets when a Live2D package ships without
 * `.exp3.json` expressions or `.motion3.json` motions. Every value is clamped
 * strictly within the loaded model's declared parameter bounds.
 */
export function suggestL2dDefaultStates(controls: L2DControls): SuggestedAvatarState<L2DState>[] {
  if (controls.expressions.length > 0 || controls.motions.length > 0 || controls.parameters.length === 0) {
    return [];
  }
  const byId = new Map(controls.parameters.map((param) => [param.id, param]));
  const presets: SuggestedAvatarState<L2DState>[] = [];
  const seen = new Set<string>();
  for (const recipe of CUBISM_EMOTION_RECIPES) {
    const parameters: Record<string, number> = {};
    for (const [id, desired] of recipe.targets) {
      const param = byId.get(id);
      if (!param || !Number.isFinite(param.min) || !Number.isFinite(param.max)) continue;
      const clamped = Math.max(param.min, Math.min(param.max, desired));
      if (Math.abs(clamped - param.default) > 1e-4) {
        parameters[id] = Number(clamped.toFixed(4));
      }
    }
    const keys = Object.keys(parameters).sort();
    if (!keys.length) continue;
    const signature = keys.map((k) => `${k}=${parameters[k]}`).join("|");
    if (seen.has(signature)) continue;
    seen.add(signature);
    presets.push({
      tagKey: recipe.tagKey,
      state: { parameters, expressions: [], motion: "" },
    });
  }
  if (!presets.length) return [];
  return [{ tagKey: "neutral", state: neutralState() }, ...presets];
}
