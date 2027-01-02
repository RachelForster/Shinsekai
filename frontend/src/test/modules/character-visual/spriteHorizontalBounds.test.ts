import { afterEach, describe, expect, it, vi } from "vitest";

import {
  boundsFromFramePresentation,
  cacheHorizontalBounds,
  clearHorizontalBoundsCache,
  FULL_HORIZONTAL_BOUNDS,
  getCachedHorizontalBounds,
  HORIZONTAL_TRIM_ALPHA_THRESHOLD,
  horizontalTrimSurfaceStyle,
  isHorizontalTrimmed,
  measureAlphaHorizontalBounds,
  measureElementHorizontalBounds,
  normalizeHorizontalBounds,
  probeCrossOriginHorizontalBounds,
  unionHorizontalBounds,
} from "../../../modules/character-visual/spriteHorizontalBounds";

function makeRgba(
  width: number,
  height: number,
  fillRect?: { x0: number; x1: number; y0?: number; y1?: number; alpha: number },
) {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fillRect) {
    const y0 = fillRect.y0 ?? 0;
    const y1 = fillRect.y1 ?? height;
    for (let y = y0; y < y1; y++) {
      for (let x = fillRect.x0; x < fillRect.x1; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = fillRect.alpha;
      }
    }
  }
  return data;
}

afterEach(() => {
  clearHorizontalBoundsCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("measureAlphaHorizontalBounds", () => {
  it("trims left-only, right-only, and asymmetric horizontal transparent margins", () => {
    const leftOnly = makeRgba(100, 10, { x0: 30, x1: 100, alpha: 255 });
    expect(measureAlphaHorizontalBounds(leftOnly, 100, 10)).toEqual({ left: 0.3, right: 1 });

    const rightOnly = makeRgba(100, 10, { x0: 0, x1: 65, alpha: 255 });
    expect(measureAlphaHorizontalBounds(rightOnly, 100, 10)).toEqual({ left: 0, right: 0.65 });

    const asymmetric = makeRgba(100, 10, { x0: 20, x1: 70, alpha: 255 });
    expect(measureAlphaHorizontalBounds(asymmetric, 100, 10)).toEqual({ left: 0.2, right: 0.7 });
  });

  it("ignores faint alpha < 16 rembg halo while keeping alpha >= 16 sprite pixels", () => {
    const data = makeRgba(100, 10, { x0: 25, x1: 75, alpha: HORIZONTAL_TRIM_ALPHA_THRESHOLD });
    // Add alpha = 15 noise on far left and far right edges.
    for (let y = 0; y < 10; y++) {
      data[(y * 100 + 2) * 4 + 3] = HORIZONTAL_TRIM_ALPHA_THRESHOLD - 1;
      data[(y * 100 + 97) * 4 + 3] = 8;
    }
    expect(measureAlphaHorizontalBounds(data, 100, 10)).toEqual({ left: 0.25, right: 0.75 });
  });

  it("falls back to full bounds for fully opaque, fully transparent, tiny specks, and negligible edges", () => {
    const opaque = makeRgba(100, 10, { x0: 0, x1: 100, alpha: 255 });
    expect(measureAlphaHorizontalBounds(opaque, 100, 10)).toBe(FULL_HORIZONTAL_BOUNDS);

    const empty = makeRgba(100, 10);
    expect(measureAlphaHorizontalBounds(empty, 100, 10)).toBe(FULL_HORIZONTAL_BOUNDS);

    const speck = makeRgba(100, 10, { x0: 48, x1: 51, alpha: 255 });
    expect(measureAlphaHorizontalBounds(speck, 100, 10)).toBe(FULL_HORIZONTAL_BOUNDS);

    const negligible = makeRgba(1000, 4, { x0: 2, x1: 998, alpha: 255 });
    expect(measureAlphaHorizontalBounds(negligible, 1000, 4)).toBe(FULL_HORIZONTAL_BOUNDS);

    expect(measureAlphaHorizontalBounds(new Uint8ClampedArray(0), 0, 0)).toBe(FULL_HORIZONTAL_BOUNDS);
  });
});

describe("horizontal trim helpers and presentation bounds", () => {
  it("computes trim state, CSS crop styles, and unions", () => {
    expect(isHorizontalTrimmed(undefined)).toBe(false);
    expect(isHorizontalTrimmed(FULL_HORIZONTAL_BOUNDS)).toBe(false);
    expect(isHorizontalTrimmed({ left: 0.2, right: 0.7 })).toBe(true);

    expect(horizontalTrimSurfaceStyle(FULL_HORIZONTAL_BOUNDS)).toBeUndefined();
    expect(horizontalTrimSurfaceStyle({ left: 0.2, right: 0.7 })).toEqual({
      left: "-40%",
      width: "200%",
    });

    expect(normalizeHorizontalBounds(Number.NaN, 0.5)).toBe(FULL_HORIZONTAL_BOUNDS);
    expect(boundsFromFramePresentation(undefined)).toBeUndefined();
    expect(boundsFromFramePresentation([0.2, 0.1, 0.8, 0.9])).toEqual({ left: 0.2, right: 0.8 });
    expect(unionHorizontalBounds(undefined, undefined)).toBe(FULL_HORIZONTAL_BOUNDS);
    expect(unionHorizontalBounds({ left: 0.2, right: 0.6 }, undefined)).toEqual({ left: 0.2, right: 0.6 });
    expect(unionHorizontalBounds(undefined, { left: 0.3, right: 0.8 })).toEqual({ left: 0.3, right: 0.8 });
    expect(unionHorizontalBounds({ left: 0.2, right: 0.6 }, { left: 0.3, right: 0.8 })).toEqual({
      left: 0.2,
      right: 0.8,
    });
  });

  it("evicts oldest cache entries past capacity", () => {
    for (let index = 0; index < 260; index++) {
      cacheHorizontalBounds(`sprite-${index}.png`, { left: 0.1, right: 0.9 });
    }
    expect(getCachedHorizontalBounds("sprite-0.png")).toBeUndefined();
    expect(getCachedHorizontalBounds("sprite-259.png")).toEqual({ left: 0.1, right: 0.9 });
  });
});

describe("DOM measurement and CORS probe", () => {
  it("measures image bounds via canvas, caches hits, and skips zero or missing-context elements", () => {
    const img = document.createElement("img");
    expect(measureElementHorizontalBounds("empty.png", img)).toEqual({
      bounds: FULL_HORIZONTAL_BOUNDS,
      tainted: false,
    });
    expect(getCachedHorizontalBounds("empty.png")).toBeUndefined();

    Object.defineProperties(img, { naturalWidth: { value: 100 }, naturalHeight: { value: 200 } });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValueOnce(null);
    expect(measureElementHorizontalBounds("noctx.png", img)).toEqual({
      bounds: FULL_HORIZONTAL_BOUNDS,
      tainted: false,
    });
    expect(getCachedHorizontalBounds("noctx.png")).toBeUndefined();

    const rgba = makeRgba(100, 200, { x0: 25, x1: 75, alpha: 255 });
    const getImageData = vi.fn().mockReturnValue({ data: rgba });
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: vi.fn(), getImageData } as unknown as CanvasRenderingContext2D);

    expect(measureElementHorizontalBounds("char.png", img)).toEqual({
      bounds: { left: 0.25, right: 0.75 },
      tainted: false,
    });
    expect(getCachedHorizontalBounds("char.png")).toEqual({ left: 0.25, right: 0.75 });

    // Second call uses cache without touching canvas.
    expect(measureElementHorizontalBounds("char.png", img)).toEqual({
      bounds: { left: 0.25, right: 0.75 },
      tainted: false,
    });
    expect(getContext).toHaveBeenCalledTimes(1);
  });

  it("reports SecurityError as tainted without caching", () => {
    const img = document.createElement("img");
    Object.defineProperties(img, { naturalWidth: { value: 100 }, naturalHeight: { value: 100 } });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => {
        throw Object.assign(new Error("Tainted canvas"), { name: "SecurityError" });
      },
    } as unknown as CanvasRenderingContext2D);

    expect(measureElementHorizontalBounds("http://other/sprite.png", img)).toEqual({
      bounds: FULL_HORIZONTAL_BOUNDS,
      tainted: true,
    });
    expect(getCachedHorizontalBounds("http://other/sprite.png")).toBeUndefined();
  });

  it("probes cross-origin images with deduplication, caches errors, and bypasses videos", async () => {
    await expect(probeCrossOriginHorizontalBounds("clip.webm")).resolves.toEqual(FULL_HORIZONTAL_BOUNDS);
    await expect(probeCrossOriginHorizontalBounds("")).resolves.toEqual(FULL_HORIZONTAL_BOUNDS);

    const rgba = makeRgba(100, 100, { x0: 10, x1: 60, alpha: 255 });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: rgba }),
    } as unknown as CanvasRenderingContext2D);

    const created: Array<{ crossOrigin: string | null; onload: (() => void) | null; onerror: (() => void) | null }> =
      [];
    class MockImage {
      crossOrigin: string | null = null;
      naturalWidth = 100;
      naturalHeight = 100;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        created.push(this);
      }
    }
    vi.stubGlobal("Image", MockImage);

    const p1 = probeCrossOriginHorizontalBounds("http://127.0.0.1/api/media?path=a.png");
    const p2 = probeCrossOriginHorizontalBounds("http://127.0.0.1/api/media?path=a.png");
    expect(created).toHaveLength(1);
    expect(created[0].crossOrigin).toBe("anonymous");
    created[0].onload?.();

    await expect(p1).resolves.toEqual({ left: 0.1, right: 0.6 });
    await expect(p2).resolves.toEqual({ left: 0.1, right: 0.6 });

    const pErr = probeCrossOriginHorizontalBounds("http://127.0.0.1/api/media?path=broken.png");
    expect(created).toHaveLength(2);
    created[1].onerror?.();
    await expect(pErr).resolves.toEqual(FULL_HORIZONTAL_BOUNDS);
    expect(getCachedHorizontalBounds("http://127.0.0.1/api/media?path=broken.png")).toEqual(FULL_HORIZONTAL_BOUNDS);
  });
});
