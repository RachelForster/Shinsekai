import type { ReactNode } from "react";

import { horizontalTrimSurfaceStyle, type HorizontalBounds } from "./spriteHorizontalBounds";

export function HorizontalTrimFrame({
  bounds,
  children,
  dimensions,
  fallbackAspect,
  unclipped = false,
}: {
  bounds: HorizontalBounds;
  children: ReactNode;
  dimensions?: readonly [number, number];
  fallbackAspect: number;
  unclipped?: boolean;
}) {
  const span = bounds.right - bounds.left;
  const frameAspect =
    dimensions && dimensions[1] > 0 && span > 0 ? (dimensions[0] * span) / dimensions[1] : fallbackAspect;
  const frameClass = unclipped
    ? "character-visual__trim-frame character-visual__trim-frame--unclipped"
    : "character-visual__trim-frame";
  return (
    <div className={frameClass} style={{ aspectRatio: frameAspect }}>
      <div className="character-visual__horizontal-crop" style={horizontalTrimSurfaceStyle(bounds)}>
        {children}
      </div>
    </div>
  );
}
