export type SolidUiResizeCorner = "nw" | "ne" | "sw" | "se";

export const RESIZE_RIM_ACTIVATION_RADIUS_PX = 116;
export const RESIZE_RIM_PEAK_RADIUS_PX = 18;
export const RESIZE_RIM_OUTSIDE_MARGIN_PX = 48;

export interface CornerProximityRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CornerProximitySize {
  width: number;
  height: number;
}

export interface CornerProximityPoint {
  x: number;
  y: number;
}

export interface CornerProximityOptions {
  activationRadiusPx?: number;
  outsideMarginPx?: number;
  peakRadiusPx?: number;
}

export interface CornerProximityState {
  activeCorner: SolidUiResizeCorner | null;
  engaged: boolean;
  opacity: number;
  scale: number;
  x: number;
  y: number;
}

const INACTIVE_PROXIMITY: CornerProximityState = {
  activeCorner: null,
  engaged: false,
  opacity: 0,
  scale: 1,
  x: 0,
  y: 0,
};

function cornerAnchor(rect: CornerProximityRect, corner: SolidUiResizeCorner): CornerProximityPoint {
  return {
    x: corner === "nw" || corner === "sw" ? rect.left : rect.left + rect.width,
    y: corner === "nw" || corner === "ne" ? rect.top : rect.top + rect.height,
  };
}

/**
 * Compute cursor-driven rim light coordinates and intensity relative to the active resize corners
 * of a dialog or input surface, compensating for CSS transform scaling on the host container.
 */
export function computeCornerProximity(
  point: CornerProximityPoint,
  rect: CornerProximityRect,
  localSize: CornerProximitySize,
  corners: readonly SolidUiResizeCorner[],
  options: CornerProximityOptions = {},
): CornerProximityState {
  if (rect.width <= 0 || rect.height <= 0 || corners.length === 0) {
    return INACTIVE_PROXIMITY;
  }

  const activationRadiusPx = options.activationRadiusPx ?? RESIZE_RIM_ACTIVATION_RADIUS_PX;
  const peakRadiusPx = options.peakRadiusPx ?? RESIZE_RIM_PEAK_RADIUS_PX;
  const outsideMarginPx = options.outsideMarginPx ?? RESIZE_RIM_OUTSIDE_MARGIN_PX;

  let nearestCorner: SolidUiResizeCorner | null = null;
  let minDist = Infinity;

  for (const corner of corners) {
    const anchor = cornerAnchor(rect, corner);
    const dist = Math.hypot(point.x - anchor.x, point.y - anchor.y);
    if (dist < minDist) {
      minDist = dist;
      nearestCorner = corner;
    }
  }

  const outX = Math.max(rect.left - point.x, 0, point.x - (rect.left + rect.width));
  const outY = Math.max(rect.top - point.y, 0, point.y - (rect.top + rect.height));
  const outsideDist = Math.hypot(outX, outY);

  if (!nearestCorner || minDist >= activationRadiusPx || outsideDist >= outsideMarginPx) {
    return INACTIVE_PROXIMITY;
  }

  const engaged = minDist <= peakRadiusPx && outsideDist === 0;
  const cornerRange = Math.max(1, activationRadiusPx - peakRadiusPx);
  const cornerStrength =
    minDist <= peakRadiusPx ? 1 : Math.pow(Math.max(0, 1 - (minDist - peakRadiusPx) / cornerRange), 1.8);

  let outsideFactor = 1;
  if (outsideDist > 0) {
    const v = Math.max(0, 1 - outsideDist / Math.max(1, outsideMarginPx));
    outsideFactor = v * v * (3 - 2 * v);
  }

  const opacity = Math.min(1, Math.max(0, cornerStrength * outsideFactor));
  const scaleX = localSize.width > 0 ? rect.width / localSize.width : 1;
  const scaleY = localSize.height > 0 ? rect.height / localSize.height : 1;
  const scale = Math.min(2, Math.max(0.5, (scaleX + scaleY) / 2));

  return {
    activeCorner: nearestCorner,
    engaged,
    opacity,
    scale,
    x: (point.x - rect.left) / scaleX,
    y: (point.y - rect.top) / scaleY,
  };
}
