import type { MutableRefObject } from "react";

import { PERCEPTION_BOUNDS, PERCEPTION_DEFAULTS } from "../../../shared/config/perceptionDefaults";

export const DIFF_GRID_WIDTH = 64;
export const DIFF_GRID_HEIGHT = 36;
export const DIFF_REGION_WIDTH = 16;
export const DIFF_REGION_HEIGHT = 12;
export const JPEG_QUALITY = 0.76;
export const MAX_UNCHANGED_FRAME_INTERVAL_MS = 12_000;
export const OCR_FRAME_MAX_SIDE = PERCEPTION_DEFAULTS.frameMaxSide;
export const BLACK_FRAME_NOTICE_MS = 8_000;

export function computeScaledDimensions(sourceWidth: number, sourceHeight: number, maxSide: number) {
  const safeMax = Math.min(
    PERCEPTION_BOUNDS.frameMaxSide.max,
    Math.max(PERCEPTION_BOUNDS.frameMaxSide.min, Math.round(maxSide || PERCEPTION_DEFAULTS.frameMaxSide)),
  );
  const longest = Math.max(sourceWidth, sourceHeight);
  if (longest <= 0) {
    return { height: 288, width: 512 };
  }
  const scale = longest > safeMax ? safeMax / longest : 1;
  const width = Math.max(2, Math.round((sourceWidth * scale) / 2) * 2);
  const height = Math.max(2, Math.round((sourceHeight * scale) / 2) * 2);
  return { height, width };
}

export function extractLumaGrid(ctx: CanvasRenderingContext2D): Uint8Array {
  const { data } = ctx.getImageData(0, 0, DIFF_GRID_WIDTH, DIFF_GRID_HEIGHT);
  const pixelCount = DIFF_GRID_WIDTH * DIFF_GRID_HEIGHT;
  const luma = new Uint8Array(pixelCount);
  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    // Integer Rec.601 luma approximation: (77*R + 150*G + 29*B) >> 8
    luma[i] = (77 * data[p]! + 150 * data[p + 1]! + 29 * data[p + 2]!) >> 8;
  }
  return luma;
}

export function maxRegionLumaDiff(prev: Uint8Array, next: Uint8Array): number {
  let peak = 0;
  for (let top = 0; top < DIFF_GRID_HEIGHT; top += DIFF_REGION_HEIGHT) {
    for (let left = 0; left < DIFF_GRID_WIDTH; left += DIFF_REGION_WIDTH) {
      let sum = 0;
      for (let row = top; row < top + DIFF_REGION_HEIGHT; row += 1) {
        const start = row * DIFF_GRID_WIDTH + left;
        for (let index = start; index < start + DIFF_REGION_WIDTH; index += 1) {
          sum += Math.abs(next[index]! - prev[index]!);
        }
      }
      peak = Math.max(peak, sum);
    }
  }
  return peak / (DIFF_REGION_WIDTH * DIFF_REGION_HEIGHT * 255);
}

export function sampleLumaFromVideo(
  video: HTMLVideoElement,
  diffCanvasRef: MutableRefObject<HTMLCanvasElement | null>,
): { isBlack: boolean; luma: Uint8Array } | null {
  let diffCanvas = diffCanvasRef.current;
  if (!diffCanvas) {
    diffCanvas = document.createElement("canvas");
    diffCanvas.width = DIFF_GRID_WIDTH;
    diffCanvas.height = DIFF_GRID_HEIGHT;
    diffCanvasRef.current = diffCanvas;
  }
  const diffCtx = diffCanvas.getContext("2d", { willReadFrequently: true });
  if (!diffCtx) {
    return null;
  }
  diffCtx.drawImage(video, 0, 0, DIFF_GRID_WIDTH, DIFF_GRID_HEIGHT);
  const luma = extractLumaGrid(diffCtx);
  const isBlack = luma.every((pixel) => pixel <= 4);
  return { isBlack, luma };
}

export function encodeVideoFrameJpeg(
  video: HTMLVideoElement,
  uploadCanvasRef: MutableRefObject<HTMLCanvasElement | null>,
  maxSide: number,
): { height: number; imageBase64: string; width: number } | null {
  const { width, height } = computeScaledDimensions(video.videoWidth, video.videoHeight, maxSide);
  let uploadCanvas = uploadCanvasRef.current;
  if (!uploadCanvas) {
    uploadCanvas = document.createElement("canvas");
    uploadCanvasRef.current = uploadCanvas;
  }
  if (uploadCanvas.width !== width || uploadCanvas.height !== height) {
    uploadCanvas.width = width;
    uploadCanvas.height = height;
  }
  const uploadCtx = uploadCanvas.getContext("2d");
  if (!uploadCtx) {
    return null;
  }
  uploadCtx.imageSmoothingQuality = "high";
  uploadCtx.drawImage(video, 0, 0, width, height);
  const dataUrl = uploadCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
  const commaIdx = dataUrl.indexOf(",");
  const imageBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  if (!imageBase64) {
    return null;
  }
  return { height, imageBase64, width };
}
