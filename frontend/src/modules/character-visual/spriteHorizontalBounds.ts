import type { CSSProperties } from "react";

import { isVideoMedia } from "../../shared/assets/visualMedia";
import type { VisualMediaElement } from "../../shared/ui/VisualMedia";

/** Normalized horizontal visible bounds (`[left, right]` in `[0, 1]`). */
export interface HorizontalBounds {
  readonly left: number;
  readonly right: number;
}

export const FULL_HORIZONTAL_BOUNDS: Readonly<HorizontalBounds> = Object.freeze({ left: 0, right: 1 });
export const HORIZONTAL_TRIM_ALPHA_THRESHOLD = 16;

const MAX_SAMPLE_DIMENSION = 512;
const MIN_TRIMMED_SPAN = 0.05;
const EDGE_EPSILON = 0.004;
const MAX_CACHE_ENTRIES = 256;

const boundsCache = new Map<string, HorizontalBounds>();
const pendingProbes = new Map<string, Promise<HorizontalBounds>>();

export function isHorizontalTrimmed(bounds: HorizontalBounds | undefined): boolean {
  return Boolean(bounds && (bounds.left > 0 || bounds.right < 1));
}

export function normalizeHorizontalBounds(left: number, right: number): HorizontalBounds {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return FULL_HORIZONTAL_BOUNDS;
  const clampedLeft = Math.max(0, Math.min(1, left));
  const clampedRight = Math.max(0, Math.min(1, right));
  if (clampedRight - clampedLeft < MIN_TRIMMED_SPAN) return FULL_HORIZONTAL_BOUNDS;
  if (clampedLeft <= EDGE_EPSILON && clampedRight >= 1 - EDGE_EPSILON) return FULL_HORIZONTAL_BOUNDS;
  return { left: clampedLeft, right: clampedRight };
}

/** Shifts and widens the inner surface so `[left, right]` spans `[0%, 100%]` of the trim frame. */
export function horizontalTrimSurfaceStyle(bounds: HorizontalBounds | undefined): CSSProperties | undefined {
  if (!isHorizontalTrimmed(bounds)) return undefined;
  const span = bounds!.right - bounds!.left;
  if (!(span > 0)) return undefined;
  const formatPct = (value: number) => `${Number(value.toFixed(4))}%`;
  return {
    left: formatPct((-bounds!.left / span) * 100),
    width: formatPct((1 / span) * 100),
  };
}

export function measureAlphaHorizontalBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = HORIZONTAL_TRIM_ALPHA_THRESHOLD,
): HorizontalBounds {
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) return FULL_HORIZONTAL_BOUNDS;

  let minX = -1;
  outerLeft: for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (rgba[(y * width + x) * 4 + 3] >= threshold) {
        minX = x;
        break outerLeft;
      }
    }
  }
  if (minX < 0) return FULL_HORIZONTAL_BOUNDS;

  let maxX = width - 1;
  outerRight: for (let x = width - 1; x >= minX; x--) {
    for (let y = 0; y < height; y++) {
      if (rgba[(y * width + x) * 4 + 3] >= threshold) {
        maxX = x;
        break outerRight;
      }
    }
  }
  return normalizeHorizontalBounds(minX / width, (maxX + 1) / width);
}

export function boundsFromFramePresentation(
  bounds: readonly [number, number, number, number] | undefined,
): HorizontalBounds | undefined {
  if (!bounds || bounds.length < 4 || !Number.isFinite(bounds[0]) || !Number.isFinite(bounds[2])) {
    return undefined;
  }
  return normalizeHorizontalBounds(bounds[0], bounds[2]);
}

export function unionHorizontalBounds(
  a: HorizontalBounds | undefined,
  b: HorizontalBounds | undefined,
): HorizontalBounds {
  if (!a && !b) return FULL_HORIZONTAL_BOUNDS;
  if (!a) return normalizeHorizontalBounds(b!.left, b!.right);
  if (!b) return normalizeHorizontalBounds(a.left, a.right);
  return normalizeHorizontalBounds(Math.min(a.left, b.left), Math.max(a.right, b.right));
}

export function getCachedHorizontalBounds(src: string): HorizontalBounds | undefined {
  if (!src) return undefined;
  const cached = boundsCache.get(src);
  if (!cached) return undefined;
  boundsCache.delete(src);
  boundsCache.set(src, cached);
  return cached;
}

export function cacheHorizontalBounds(src: string, bounds: HorizontalBounds): HorizontalBounds {
  if (!src) return bounds;
  boundsCache.delete(src);
  if (boundsCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = boundsCache.keys().next().value;
    if (oldest !== undefined) boundsCache.delete(oldest);
  }
  boundsCache.set(src, bounds);
  return bounds;
}

export function clearHorizontalBoundsCache(): void {
  boundsCache.clear();
  pendingProbes.clear();
}

function elementDimensions(element: VisualMediaElement): { width: number; height: number } {
  if (typeof HTMLVideoElement !== "undefined" && element instanceof HTMLVideoElement) {
    return { width: element.videoWidth, height: element.videoHeight };
  }
  if ("videoWidth" in element && "videoHeight" in element) {
    return { width: element.videoWidth, height: element.videoHeight };
  }
  return { width: element.naturalWidth, height: element.naturalHeight };
}

function measureElementCanvas(
  element: VisualMediaElement,
  width: number,
  height: number,
): { bounds: HorizontalBounds; tainted: boolean; measured: boolean } {
  const scale = Math.min(1, MAX_SAMPLE_DIMENSION / Math.max(width, height));
  const sampleWidth = Math.max(1, Math.round(width * scale));
  const sampleHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = sampleWidth;
  canvas.height = sampleHeight;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext("2d", { willReadFrequently: true });
  } catch {
    context = null;
  }
  if (!context) return { bounds: FULL_HORIZONTAL_BOUNDS, tainted: false, measured: false };
  try {
    context.drawImage(element, 0, 0, sampleWidth, sampleHeight);
    const imageData = context.getImageData(0, 0, sampleWidth, sampleHeight);
    return {
      bounds: measureAlphaHorizontalBounds(imageData.data, sampleWidth, sampleHeight),
      tainted: false,
      measured: true,
    };
  } catch (error) {
    const tainted = (error as { name?: unknown } | null)?.name === "SecurityError";
    return { bounds: FULL_HORIZONTAL_BOUNDS, tainted, measured: false };
  }
}

export function measureElementHorizontalBounds(
  src: string,
  element: VisualMediaElement,
): { bounds: HorizontalBounds; tainted: boolean } {
  const cached = getCachedHorizontalBounds(src);
  if (cached) return { bounds: cached, tainted: false };
  const { width, height } = elementDimensions(element);
  if (!(width > 0 && height > 0)) return { bounds: FULL_HORIZONTAL_BOUNDS, tainted: false };
  const result = measureElementCanvas(element, width, height);
  if (result.measured) {
    cacheHorizontalBounds(src, result.bounds);
  }
  return { bounds: result.bounds, tainted: result.tainted };
}

/** Fallback probe using `crossOrigin="anonymous"` when the primary element is canvas-tainted. */
export function probeCrossOriginHorizontalBounds(src: string): Promise<HorizontalBounds> {
  if (!src) return Promise.resolve(FULL_HORIZONTAL_BOUNDS);
  const cached = getCachedHorizontalBounds(src);
  if (cached) return Promise.resolve(cached);
  if (isVideoMedia(src)) return Promise.resolve(cacheHorizontalBounds(src, FULL_HORIZONTAL_BOUNDS));
  const existing = pendingProbes.get(src);
  if (existing) return existing;

  const probe = new Promise<HorizontalBounds>((resolve) => {
    if (typeof Image === "undefined") {
      resolve(FULL_HORIZONTAL_BOUNDS);
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!(width > 0 && height > 0)) {
        resolve(cacheHorizontalBounds(src, FULL_HORIZONTAL_BOUNDS));
        return;
      }
      const result = measureElementCanvas(image, width, height);
      resolve(result.measured ? cacheHorizontalBounds(src, result.bounds) : FULL_HORIZONTAL_BOUNDS);
    };
    image.onerror = () => {
      resolve(cacheHorizontalBounds(src, FULL_HORIZONTAL_BOUNDS));
    };
    image.src = src;
  }).finally(() => {
    pendingProbes.delete(src);
  });
  pendingProbes.set(src, probe);
  return probe;
}
