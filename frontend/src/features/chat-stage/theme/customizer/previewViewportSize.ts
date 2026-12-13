import { isMobileStageViewport } from "../../dialogViewportLayout";
import type { PreviewViewportId } from "./previewViewportStyle";

/**
 * The preview's size slider. One track runs from a narrow portrait phone to a wide desktop window;
 * between the two sits a stretch where the stage does not follow the thumb, so going from portrait
 * to landscape (and back) takes a deliberate push.
 */
export const PREVIEW_SLIDER_MAX = 1000;
const PHONE_END = 160;
const LANDSCAPE_START = 260;
const RESISTANCE_MIDDLE = (PHONE_END + LANDSCAPE_START) / 2;

const PHONE_MIN_WIDTH = 360;
const PHONE_MAX_WIDTH = 520;
const PHONE_HEIGHT = 720;
const LANDSCAPE_MIN_WIDTH = 761;
const LANDSCAPE_MAX_WIDTH = 1600;
const LANDSCAPE_MIN_HEIGHT = 480;

export interface PreviewViewportSize {
  height: number;
  id: PreviewViewportId;
  width: number;
}

function sizeForWidth(width: number): PreviewViewportSize {
  if (isMobileStageViewport({ height: PHONE_HEIGHT, width })) {
    return { height: PHONE_HEIGHT, id: "mobile", width };
  }
  const height = Math.max(LANDSCAPE_MIN_HEIGHT, Math.round((width * 9) / 16));
  return { height, id: width < 1100 ? "compact" : "desktop", width };
}

export function previewSizeAt(position: number): PreviewViewportSize {
  const clamped = Math.min(PREVIEW_SLIDER_MAX, Math.max(0, position));
  if (clamped <= PHONE_END) {
    return sizeForWidth(Math.round(PHONE_MIN_WIDTH + (clamped / PHONE_END) * (PHONE_MAX_WIDTH - PHONE_MIN_WIDTH)));
  }
  if (clamped < LANDSCAPE_START) {
    return sizeForWidth(clamped < RESISTANCE_MIDDLE ? PHONE_MAX_WIDTH : LANDSCAPE_MIN_WIDTH);
  }
  const ratio = (clamped - LANDSCAPE_START) / (PREVIEW_SLIDER_MAX - LANDSCAPE_START);
  return sizeForWidth(Math.round(LANDSCAPE_MIN_WIDTH + ratio * (LANDSCAPE_MAX_WIDTH - LANDSCAPE_MIN_WIDTH)));
}

/** Where the thumb rests for a stage of this width (never inside the resistance stretch). */
export function previewPositionForWidth(width: number): number {
  if (width <= PHONE_MAX_WIDTH) {
    const ratio = (Math.max(PHONE_MIN_WIDTH, width) - PHONE_MIN_WIDTH) / (PHONE_MAX_WIDTH - PHONE_MIN_WIDTH);
    return Math.round(ratio * PHONE_END);
  }
  const bounded = Math.min(LANDSCAPE_MAX_WIDTH, Math.max(LANDSCAPE_MIN_WIDTH, width));
  const ratio = (bounded - LANDSCAPE_MIN_WIDTH) / (LANDSCAPE_MAX_WIDTH - LANDSCAPE_MIN_WIDTH);
  return Math.round(LANDSCAPE_START + ratio * (PREVIEW_SLIDER_MAX - LANDSCAPE_START));
}
