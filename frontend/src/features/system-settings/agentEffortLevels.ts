import type { ExecutorSettings } from "../../shared/platform/agentTypes";

export type ExecutorModel = ExecutorSettings["catalogs"][string]["models"][number];
export interface EffortStop {
  id: string;
  name: string;
}

const STRENGTH = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const TONES = [1, 1, 2, 3, 4, 5, 6, 6];
const rank = (id: string) => STRENGTH.indexOf(id.toLowerCase());

/** The model has no default of its own, so a level has to be chosen. */
export const needsEffort = (model: ExecutorModel) =>
  Object.keys(model.variants).length > 0 && !Object.hasOwn(model.variants, "");

/** The tools list their levels in any order; a slider has to run from weak to strong. */
export function effortLevels(model: ExecutorModel): EffortStop[] {
  const levels = Object.entries(model.efforts).map(([id, name]) => ({ id, name }));
  return levels.every(({ id }) => rank(id) >= 0) ? levels.sort((a, b) => rank(a.id) - rank(b.id)) : levels;
}

/** The level to start from after choosing a model: its own default, or the middle when it has none. */
export function startingEffort(model?: ExecutorModel): string {
  if (!model || !needsEffort(model)) return "";
  const levels = effortLevels(model);
  return levels[Math.floor((levels.length - 1) / 2)]?.id ?? "";
}

/** One colour per strength (0 = default), the same for every assistant; unnamed levels are spread over the scale. */
export function effortTone(stops: readonly EffortStop[], at: number): number {
  const id = stops[at]?.id;
  if (!id) return 0;
  const known = rank(id);
  if (known >= 0) return TONES[known];
  return stops.length < 2 ? 3 : 1 + Math.round((5 * at) / (stops.length - 1));
}
