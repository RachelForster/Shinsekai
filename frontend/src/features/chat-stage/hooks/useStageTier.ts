import { useRef } from "react";

import type { StageViewportState } from "../dialogViewportLayout";
import { resolveStageTier, type StageTier } from "../stageTier";

/** The stage's size tier, held steady around each floor (see resolveStageTier). */
export function useStageTier(viewport: StageViewportState | null): StageTier {
  const previousRef = useRef<StageTier | null>(null);
  const tier = resolveStageTier(viewport, previousRef.current);
  previousRef.current = tier;
  return tier;
}
