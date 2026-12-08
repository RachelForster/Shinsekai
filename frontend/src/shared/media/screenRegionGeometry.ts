export interface Point2D {
  x: number;
  y: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const RESIZE_HANDLES: readonly ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const FULL_SCREEN_RECT: NormalizedRect = { x: 0, y: 0, width: 1, height: 1 };

export const MIN_SELECTION_PX = 4;

const MIN_NORMALIZED_EXTENT = 0.005;

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function clampNormalizedRect(rect: NormalizedRect): NormalizedRect {
  const x = clampUnit(rect.x);
  const y = clampUnit(rect.y);
  const rawWidth = Number.isFinite(rect.width) ? Math.max(0, rect.width) : 0;
  const rawHeight = Number.isFinite(rect.height) ? Math.max(0, rect.height) : 0;
  return {
    height: Math.min(1 - y, rawHeight),
    width: Math.min(1 - x, rawWidth),
    x,
    y,
  };
}

export function normalizeRectFromPoints(start: Point2D, end: Point2D): NormalizedRect {
  const sx = clampUnit(start.x);
  const sy = clampUnit(start.y);
  const ex = clampUnit(end.x);
  const ey = clampUnit(end.y);
  return {
    height: Math.abs(ey - sy),
    width: Math.abs(ex - sx),
    x: Math.min(sx, ex),
    y: Math.min(sy, ey),
  };
}

export function normalizedRectToPixels(rect: NormalizedRect, imageWidth: number, imageHeight: number): PixelRect {
  if (!(imageWidth > 0 && imageHeight > 0)) {
    return { height: 0, width: 0, x: 0, y: 0 };
  }
  const maxX = Math.max(1, Math.round(imageWidth));
  const maxY = Math.max(1, Math.round(imageHeight));
  const clamped = clampNormalizedRect(rect);
  const x = Math.min(maxX - 1, Math.round(clamped.x * maxX));
  const y = Math.min(maxY - 1, Math.round(clamped.y * maxY));
  const right = Math.round((clamped.x + clamped.width) * maxX);
  const bottom = Math.round((clamped.y + clamped.height) * maxY);
  return {
    height: Math.max(1, Math.min(maxY - y, bottom - y)),
    width: Math.max(1, Math.min(maxX - x, right - x)),
    x,
    y,
  };
}

export function isSelectionUsable(
  rect: NormalizedRect | null,
  imageWidth: number,
  imageHeight: number,
  minPx = MIN_SELECTION_PX,
): boolean {
  if (!rect || !(imageWidth > 0 && imageHeight > 0)) {
    return false;
  }
  const clamped = clampNormalizedRect(rect);
  return clamped.width * imageWidth >= minPx && clamped.height * imageHeight >= minPx;
}

export function applySelectionMove(origin: NormalizedRect, dx: number, dy: number): NormalizedRect {
  const safe = clampNormalizedRect(origin);
  const deltaX = Number.isFinite(dx) ? dx : 0;
  const deltaY = Number.isFinite(dy) ? dy : 0;
  return {
    height: safe.height,
    width: safe.width,
    x: Math.min(Math.max(0, 1 - safe.width), Math.max(0, safe.x + deltaX)),
    y: Math.min(Math.max(0, 1 - safe.height), Math.max(0, safe.y + deltaY)),
  };
}

export function applySelectionResize(
  origin: NormalizedRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minWidth: number,
  minHeight: number,
): NormalizedRect {
  const safe = clampNormalizedRect(origin);
  const safeMinW = Math.min(1, Math.max(MIN_NORMALIZED_EXTENT, Number.isFinite(minWidth) ? minWidth : 0));
  const safeMinH = Math.min(1, Math.max(MIN_NORMALIZED_EXTENT, Number.isFinite(minHeight) ? minHeight : 0));
  const deltaX = Number.isFinite(dx) ? dx : 0;
  const deltaY = Number.isFinite(dy) ? dy : 0;

  let left = safe.x;
  let top = safe.y;
  let right = safe.x + safe.width;
  let bottom = safe.y + safe.height;

  if (handle.includes("w")) {
    left = Math.min(right - safeMinW, Math.max(0, left + deltaX));
  }
  if (handle.includes("e")) {
    right = Math.max(left + safeMinW, Math.min(1, right + deltaX));
  }
  if (handle.includes("n")) {
    top = Math.min(bottom - safeMinH, Math.max(0, top + deltaY));
  }
  if (handle.includes("s")) {
    bottom = Math.max(top + safeMinH, Math.min(1, bottom + deltaY));
  }

  return clampNormalizedRect({
    height: bottom - top,
    width: right - left,
    x: left,
    y: top,
  });
}
