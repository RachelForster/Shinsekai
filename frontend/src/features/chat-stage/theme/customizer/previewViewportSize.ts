import { isMobileStageViewport } from "../../dialogViewportLayout";
import type { PreviewViewportId } from "./previewViewportStyle";

export interface PreviewViewportSize {
  height: number;
  id: PreviewViewportId;
  /** Aspect ratio as people name it, e.g. "16:9". */
  ratio: string;
  width: number;
}

function stop(width: number, height: number, ratio: string): PreviewViewportSize {
  const id: PreviewViewportId = isMobileStageViewport({ height, width })
    ? "mobile"
    : width < 1100
      ? "compact"
      : "desktop";
  return { height, id, ratio, width };
}

/**
 * The sizes the preview steps through: common phone screens in portrait, then a portrait tablet,
 * then the usual Windows resolutions from 4:3 to ultrawide. Narrowest first.
 */
export const PREVIEW_VIEWPORT_STOPS: readonly PreviewViewportSize[] = [
  stop(360, 640, "9:16"),
  stop(360, 800, "9:20"),
  stop(393, 852, "9:19.5"),
  stop(412, 915, "9:20"),
  stop(430, 932, "9:19.5"),
  stop(768, 1024, "3:4"),
  stop(1024, 768, "4:3"),
  stop(1280, 720, "16:9"),
  stop(1280, 960, "4:3"),
  stop(1366, 768, "16:9"),
  stop(1600, 900, "16:9"),
  stop(1920, 1080, "16:9"),
  stop(2560, 1080, "21:9"),
];

export const PREVIEW_DEFAULT_PHONE_STOP = 2;
export const PREVIEW_DEFAULT_DESKTOP_STOP = 7;

export function previewSizeAt(index: number): PreviewViewportSize {
  const bounded = Math.min(PREVIEW_VIEWPORT_STOPS.length - 1, Math.max(0, Math.round(index)));
  return PREVIEW_VIEWPORT_STOPS[bounded];
}
