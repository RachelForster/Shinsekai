import type { StageViewportState } from "./dialogViewportLayout";

/**
 * How much room the stage has. The UI first shrinks as a whole (resolveStageAutoScale); the tier
 * then decides what gives way once shrinking alone is not enough.
 */
export type StageTier = "roomy" | "standard" | "compact" | "tiny";

/** Roomiest first: a tier applies when the stage is at least this wide and this tall. */
const STAGE_TIER_FLOORS: readonly { tier: StageTier; width: number; height: number }[] = [
  { tier: "roomy", width: 1280, height: 760 },
  { tier: "standard", width: 960, height: 560 },
  { tier: "compact", width: 720, height: 430 },
  { tier: "tiny", width: 0, height: 0 },
];

/** A stage has to clear a floor by this much to move up, so a window resting on a floor does not flicker. */
export const STAGE_TIER_HYSTERESIS_PX = 24;

function tierRank(tier: StageTier): number {
  return STAGE_TIER_FLOORS.findIndex((floor) => floor.tier === tier);
}

export function resolveStageTier(
  viewport: Pick<StageViewportState, "width" | "height"> | null | undefined,
  previous?: StageTier | null,
): StageTier {
  if (!viewport || !(viewport.width > 0) || !(viewport.height > 0)) {
    return previous ?? "standard";
  }
  const previousRank = previous ? tierRank(previous) : -1;
  for (const [rank, floor] of STAGE_TIER_FLOORS.entries()) {
    const movingUp = previousRank >= 0 && rank < previousRank;
    const margin = movingUp ? STAGE_TIER_HYSTERESIS_PX : 0;
    if (viewport.width >= floor.width + margin && viewport.height >= floor.height + margin) {
      return floor.tier;
    }
  }
  return "tiny";
}
