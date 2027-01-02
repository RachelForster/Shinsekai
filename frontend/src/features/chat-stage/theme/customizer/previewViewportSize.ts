import { isMobileStageViewport } from "../../dialogViewportLayout";
import type { PreviewViewportId } from "./previewViewportStyle";

export interface PreviewViewportSize {
  height: number;
  id: PreviewViewportId;
  /** Aspect ratio as people name it ("16:9") on a known size, as a plain figure in between. */
  ratio: string;
  width: number;
}

interface Stop {
  height: number;
  ratio: string;
  width: number;
}

/**
 * The sizes the slider passes through, from a small portrait phone to a 2K 4:3 screen: common phone
 * screens, a portrait tablet, then the usual Windows resolutions. Between two of them the stage
 * changes smoothly; on one of them the thumb catches.
 */
export const PREVIEW_VIEWPORT_STOPS: readonly Stop[] = [
  { height: 640, ratio: "9:16", width: 360 },
  { height: 800, ratio: "9:20", width: 360 },
  { height: 852, ratio: "9:19.5", width: 393 },
  { height: 915, ratio: "9:20", width: 412 },
  { height: 932, ratio: "9:19.5", width: 430 },
  { height: 1024, ratio: "3:4", width: 768 },
  { height: 768, ratio: "4:3", width: 1024 },
  { height: 720, ratio: "16:9", width: 1280 },
  { height: 768, ratio: "16:9", width: 1366 },
  { height: 900, ratio: "16:9", width: 1600 },
  { height: 1080, ratio: "21:9", width: 2560 },
  { height: 1080, ratio: "16:9", width: 1920 },
  { height: 1536, ratio: "4:3", width: 2048 },
];

export const PREVIEW_SLIDER_MAX = PREVIEW_VIEWPORT_STOPS.length - 1;
export const PREVIEW_DEFAULT_PHONE_STOP = 2;
export const PREVIEW_DEFAULT_DESKTOP_STOP = 7;
/** Within this distance of a known size the thumb settles on it. */
const CATCH_DISTANCE = 0.06;

function plainRatio(width: number, height: number): string {
  return width >= height ? `${(width / height).toFixed(2)}:1` : `1:${(height / width).toFixed(2)}`;
}

export function previewSizeAt(position: number): PreviewViewportSize {
  const bounded = Math.min(PREVIEW_SLIDER_MAX, Math.max(0, position));
  const nearest = Math.round(bounded);
  const caught = Math.abs(bounded - nearest) <= CATCH_DISTANCE;
  const lower = PREVIEW_VIEWPORT_STOPS[Math.floor(bounded)];
  const upper = PREVIEW_VIEWPORT_STOPS[Math.ceil(bounded)];
  const share = bounded - Math.floor(bounded);
  const width = caught
    ? PREVIEW_VIEWPORT_STOPS[nearest].width
    : Math.round(lower.width + (upper.width - lower.width) * share);
  const height = caught
    ? PREVIEW_VIEWPORT_STOPS[nearest].height
    : Math.round(lower.height + (upper.height - lower.height) * share);
  const id: PreviewViewportId = isMobileStageViewport({ expanded: false, height, width })
    ? "mobile"
    : width < 1100
      ? "compact"
      : "desktop";
  return { height, id, ratio: caught ? PREVIEW_VIEWPORT_STOPS[nearest].ratio : plainRatio(width, height), width };
}

/** What the editor's tier tabs ask the preview to show. */
export type PreviewTierRequest = "roomy" | "standard" | "compact" | "tiny" | "phone";

/**
 * Where the preview goes when a tier is picked for editing: a slider stop where one shows that tier,
 * otherwise a fixed window size (the slider's sizes never get as short as the two small tiers).
 */
export const PREVIEW_TIER_TARGETS: Record<PreviewTierRequest, { position: number } | PreviewViewportSize> = {
  compact: { height: 500, id: "compact", ratio: "16:9", width: 888 },
  phone: { position: PREVIEW_DEFAULT_PHONE_STOP },
  roomy: { position: 9 },
  standard: { position: PREVIEW_DEFAULT_DESKTOP_STOP },
  tiny: { height: 405, id: "compact", ratio: "16:9", width: 720 },
};
