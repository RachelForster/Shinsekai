import type { SdkModel } from "./sdk";

/** Cubism SDK 5-r.4 CubismClippingManager single-buffer limit (4 channels * 9 tiles). */
export const SINGLE_BUFFER_MAX_MASKS = 36;
/** Cubism SDK 5-r.4 CubismClippingManager multi-buffer capacity per render texture (4 channels * 8 tiles). */
export const MULTI_BUFFER_MASKS_PER_TEXTURE = 32;
/** Cap batched offscreen mask FBOs before falling back to per-drawable high-precision masking. */
export const MAX_MASK_BUFFERS = 8;

export type ClippingModel = Pick<SdkModel, "getDrawableCount" | "getDrawableMaskCounts" | "getDrawableMasks">;

export interface ClippingConfiguration {
  maskCount: number;
  maskBufferCount: number;
  highPrecision: boolean;
}

/** Count unique clipping mask combinations the same way CubismClippingManager deduplicates them. */
export function countUniqueClippingMasks(model: ClippingModel): number {
  const drawableCount = model.getDrawableCount();
  if (drawableCount <= 0) return 0;
  const maskCounts = model.getDrawableMaskCounts();
  const drawableMasks = model.getDrawableMasks();
  const unique = new Set<string>();
  for (let index = 0; index < drawableCount; index++) {
    const count = maskCounts[index] ?? 0;
    if (count <= 0) continue;
    const masks = drawableMasks[index];
    if (!masks) continue;
    const length = Math.min(count, masks.length);
    if (length <= 0) continue;
    if (length === 1) {
      unique.add(String(masks[0]));
      continue;
    }
    const sorted = Array.from({ length }, (_, offset) => masks[offset]).sort((a, b) => a - b);
    unique.add(sorted.join(","));
  }
  return unique.size;
}

/**
 * Compute Cubism renderer clipping allocation so models with >36 mask groups do not overflow
 * CubismClippingManager's single render texture and corrupt clipping across drawables.
 */
export function resolveClippingConfiguration(model: ClippingModel): ClippingConfiguration {
  const maskCount = countUniqueClippingMasks(model);
  if (maskCount <= SINGLE_BUFFER_MAX_MASKS) {
    return { maskCount, maskBufferCount: 1, highPrecision: false };
  }
  const maskBufferCount = Math.ceil(maskCount / MULTI_BUFFER_MASKS_PER_TEXTURE);
  if (maskBufferCount > MAX_MASK_BUFFERS) {
    return { maskCount, maskBufferCount: 1, highPrecision: true };
  }
  return { maskCount, maskBufferCount, highPrecision: false };
}
